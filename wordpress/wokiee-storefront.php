<?php
/**
 * Plugin Name: Wokiee Storefront Integration
 * Description: 为 Astro 店面提供货币、变体图库及 WooGraphQL 结账会话转交。
 */

defined( 'ABSPATH' ) || exit;

// 内网和回环 IP 没有可查询的国家，使用商店地址，避免 WCML 反复等待外部定位服务。
add_filter( 'woocommerce_get_geolocation', function ( $location, $ip_address ) {
	if ( ! empty( $location['country'] ) ) {
		return $location;
	}
	if ( '' !== $ip_address && (
		false === filter_var( $ip_address, FILTER_VALIDATE_IP ) ||
		false !== filter_var( $ip_address, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE )
	) ) {
		return $location;
	}
	$location['country'] = wc_get_base_location()['country'];
	return $location;
}, 10, 2 );

// 游客购物车和 Customer 数据随会话变化，不能使用公共 GraphQL 结果缓存。
add_filter( 'graphql_cache_is_object_cache_enabled', function ( $enabled, $request ) {
	if ( ! empty( $_SERVER['HTTP_WOOCOMMERCE_SESSION'] ) || ! empty( $_SERVER['HTTP_X_WOKIEE_PUBLIC_CACHE'] ) ) {
		return false;
	}
	if ( $request && method_exists( $request, 'get_query_analyzer' ) ) {
		$types = array_map( 'strtolower', $request->get_query_analyzer()->get_query_types() );
		if ( array_intersect( [ 'cart', 'customer' ], $types ) ) {
			return false;
		}
	}
	return $enabled;
}, 10, 2 );

// Astro 管理公开商品查询的有效期，回源响应避免再次进入共享缓存。
add_filter( 'graphql_response_headers_to_send', function ( $headers ) {
	if ( ! empty( $_SERVER['HTTP_X_WOKIEE_PUBLIC_CACHE'] ) ) {
		$headers['Cache-Control'] = 'no-store';
	}
	return $headers;
}, PHP_INT_MAX );

add_filter( 'option_woographql_settings', function ( $settings ) {
	$settings = is_array( $settings ) ? $settings : [];
	$fields = $settings['enable_authorizing_url_fields'] ?? [];
	$settings['enable_authorizing_url_fields'] = array_merge(
		is_array( $fields ) ? $fields : [],
		[ 'checkout_url' => 'checkout_url' ]
	);
	// 新站尚未保存 WooGraphQL 设置时，路由也需要同一 nonce 参数名。
	if ( empty( $settings['checkout_url_nonce_param'] ) ) {
		$settings['checkout_url_nonce_param'] = '_wc_checkout';
	}
	return $settings;
} );

function wokiee_storefront_shipping_progress() {
	if ( ! function_exists( 'WC' ) || ! WC()->cart || ! WC()->customer || ! WC()->cart->needs_shipping() ) {
		return null;
	}
	$packages = WC()->cart->get_shipping_packages();
	if ( count( $packages ) !== 1 ) {
		return null;
	}
	$zone = WC_Shipping_Zones::get_zone_matching_package( reset( $packages ) );
	$progress = null;
	foreach ( $zone->get_shipping_methods( true ) as $method ) {
		if ( ! $method instanceof WC_Shipping_Free_Shipping || ! in_array( $method->requires, [ 'min_amount', 'either' ], true ) || (float) $method->min_amount <= 0 ) {
			continue;
		}
		$amount = WC()->cart->get_displayed_subtotal();
		if ( 'no' === $method->ignore_discounts ) {
			$amount -= WC()->cart->get_discount_total();
			if ( WC()->cart->display_prices_including_tax() ) {
				$amount -= WC()->cart->get_discount_tax();
			}
		}
		$amount = round( max( 0, $amount ), wc_get_price_decimals() );
		$qualified = $amount >= (float) $method->min_amount;
		if ( 'either' === $method->requires ) {
			foreach ( WC()->cart->get_coupons() as $coupon ) {
				if ( $coupon->is_valid() && $coupon->get_free_shipping() ) {
					$qualified = true;
					break;
				}
			}
		}
		$candidate = [ 'threshold' => (float) $method->min_amount, 'amount' => $amount, 'qualified' => $qualified ];
		if ( ! $progress || $qualified || ( ! $progress['qualified'] && $candidate['threshold'] - $amount < $progress['threshold'] - $progress['amount'] ) ) {
			$progress = $candidate;
		}
		if ( $progress['qualified'] ) {
			break;
		}
	}
	return $progress;
}

// 免运费达到门槛后优先使用 WooCommerce 返回的 Free shipping 费率。
add_filter( 'woocommerce_package_rates', function ( $rates ) {
	$free_shipping_rates = [];
	foreach ( $rates as $key => $rate ) {
		if ( $rate instanceof WC_Shipping_Rate && 'free_shipping' === $rate->get_method_id() ) {
			$free_shipping_rates[ $key ] = $rate;
		}
	}
	return $free_shipping_rates ?: $rates;
}, 100 );

add_action( 'woocommerce_blocks_loaded', function () {
	woocommerce_store_api_register_endpoint_data( [
		'endpoint' => \Automattic\WooCommerce\StoreApi\Schemas\V1\CartSchema::IDENTIFIER,
		'namespace' => 'wokiee_shipping_progress',
		'data_callback' => function () {
			return wokiee_storefront_shipping_progress() ?: [];
		},
		'schema_type' => ARRAY_A,
	] );
} );

add_action( 'graphql_register_types', function () {
	register_graphql_object_type( 'StorefrontVariationImage', [
		'fields' => [
			'sourceUrl' => [ 'type' => 'String' ],
			'thumbnailUrl' => [ 'type' => 'String' ],
			'altText' => [ 'type' => 'String' ],
		],
	] );
	register_graphql_field( 'ProductVariation', 'storefrontGallery', [
		'type' => [ 'list_of' => 'StorefrontVariationImage' ],
		'resolve' => function ( $source ) {
			$variation = wc_get_product( $source->ID );
			if ( ! $variation instanceof WC_Product_Variation ) {
				return [];
			}
			// Primary 是独立存储的变体主图，其余图片沿用后台图库顺序。
			$ids = array_unique( array_merge(
				[ $variation->get_image_id( 'edit' ) ],
				$variation->get_gallery_image_ids()
			) );
			$images = [];
			foreach ( $ids as $id ) {
				$url = wp_get_attachment_image_url( $id, 'full' );
				if ( ! $id || ! $url ) {
					continue;
				}
				$images[] = [
					'sourceUrl' => $url,
					'thumbnailUrl' => wp_get_attachment_image_url( $id, 'woocommerce_thumbnail' ) ?: $url,
					'altText' => get_post_meta( $id, '_wp_attachment_image_alt', true ),
				];
			}
			return $images;
		},
	] );
	register_graphql_field( 'RootQuery', 'storefrontCurrency', [
		'type' => 'String',
		'resolve' => function () {
			return function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : null;
		},
	] );
	register_graphql_object_type( 'StorefrontShippingProgress', [
		'fields' => [
			'threshold' => [ 'type' => 'Float' ],
			'amount' => [ 'type' => 'Float' ],
			'qualified' => [ 'type' => 'Boolean' ],
		],
	] );
	register_graphql_field( 'RootQuery', 'storefrontShippingProgress', [
		'type' => 'StorefrontShippingProgress',
		'resolve' => 'wokiee_storefront_shipping_progress',
	] );
	register_graphql_field( 'RootMutation', 'storefrontShippingProgress', [
		'type' => 'StorefrontShippingProgress',
		'resolve' => 'wokiee_storefront_shipping_progress',
	] );
	register_graphql_field( 'RootQuery', 'storefrontCheckoutCartToken', [
		'type' => 'String',
		'resolve' => function () {
			if ( ! function_exists( 'WC' ) || ! WC()->session || ! class_exists( '\Automattic\WooCommerce\StoreApi\Utilities\CartTokenUtils' ) ) {
				return null;
			}
			return \Automattic\WooCommerce\StoreApi\Utilities\CartTokenUtils::get_cart_token(
				(string) WC()->session->get_customer_id()
			);
		},
	] );
} );
