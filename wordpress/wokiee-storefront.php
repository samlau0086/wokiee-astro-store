<?php
/**
 * Plugin Name: Wokiee Storefront Integration
 * Description: 为 Astro 店面提供货币、变体图库及 WooGraphQL 结账会话转交。
 */

defined( 'ABSPATH' ) || exit;

// 游客购物车和 Customer 数据随会话变化，不能使用公共 GraphQL 结果缓存。
add_filter( 'graphql_cache_is_object_cache_enabled', function ( $enabled, $request ) {
	if ( ! empty( $_SERVER['HTTP_WOOCOMMERCE_SESSION'] ) ) {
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
