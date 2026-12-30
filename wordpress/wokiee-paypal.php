<?php
/**
 * Plugin Name: Wokiee PayPal Checkout
 * Description: 通过 Store API 将 Payment Plugins PayPal 接入 Astro 结账。
 */

defined( 'ABSPATH' ) || exit;

function wokiee_paypal_config() {
	$data = [ 'methods' => [], 'order_id' => '' ];
	if ( ! function_exists( 'wc_ppcp_get_container' ) || ! WC()->cart ) {
		return $data;
	}
	$settings = wc_ppcp_get_container()->get( \PaymentPlugins\WooCommerce\PPCP\Admin\Settings\APISettings::class );
	if ( ! $settings->is_connected() || ( $settings->is_admin_only_mode() && ! current_user_can( 'manage_woocommerce' ) ) ) {
		return $data;
	}
	$data['client_id'] = $settings->get_client_id();
	$data['environment'] = $settings->get_environment();
	$data['currency'] = get_woocommerce_currency();
	$data['country'] = WC()->countries->get_base_country();
	$data['display_name'] = get_bloginfo( 'name' );
	$labels = [ 'ppcp' => 'PayPal', 'ppcp_card' => 'Credit or debit card', 'ppcp_googlepay' => 'Google Pay', 'ppcp_applepay' => 'Apple Pay' ];
	foreach ( WC()->payment_gateways()->get_available_payment_gateways() as $id => $gateway ) {
		if ( isset( $labels[ $id ] ) ) {
			$data['methods'][ $id ] = [
				'title' => wp_strip_all_tags( $gateway->get_option( 'title_text' ) ?: $labels[ $id ] ),
				'description' => wp_strip_all_tags( $gateway->get_description() ),
				'intent' => strtolower( $gateway->get_option( 'intent', 'capture' ) ),
			];
		}
	}
	$data['order_id'] = WC()->session->get( 'wokiee_paypal_order', [] )['id'] ?? '';
	return $data;
}

add_action( 'woocommerce_blocks_loaded', function () {
	woocommerce_store_api_register_endpoint_data( [
		'endpoint' => \Automattic\WooCommerce\StoreApi\Schemas\V1\CartSchema::IDENTIFIER,
		'namespace' => 'wokiee_paypal',
		'data_callback' => 'wokiee_paypal_config',
		'schema_type' => ARRAY_A,
	] );
	woocommerce_store_api_register_update_callback( [
		'namespace' => 'wokiee_paypal',
		'callback' => function ( $data ) {
			$config = wokiee_paypal_config();
			$method = $data['payment_method'] ?? '';
			if ( ! is_string( $method ) || ! isset( $config['methods'][ $method ] ) || WC()->cart->is_empty() ) {
				throw new \Exception( 'This payment method is unavailable.' );
			}
			$total = (string) wc_add_number_precision( WC()->cart->get_total( 'edit' ) );
			if ( ( $data['expected_total'] ?? '' ) !== $total ) {
				throw new \Exception( 'Your order total has changed. Review your order again.' );
			}
			// 复用插件的工厂、3DS 配置和会话绑定，金额及地址均取自服务端购物车。
			$params = [
				'payment_method' => $method,
				'context' => 'checkout',
				'checkout_blocks' => true,
				'address_provided' => true,
				'ship_to_different_address' => true,
			];
			foreach ( [ 'billing', 'shipping' ] as $prefix ) {
				$address = WC()->customer->{ "get_{$prefix}" }();
				foreach ( $address as $key => $value ) {
					$params[ "{$prefix}_{$key}" ] = $value;
				}
			}
			$request = new WP_REST_Request( 'POST', '/wc-ppcp/v1/cart/order' );
			$request->set_header( 'Content-Type', 'application/json' );
			$request->set_body( wp_json_encode( $params ) );
			$response = rest_do_request( $request );
			if ( $response->is_error() ) {
				throw new \Exception( $response->as_error()->get_error_message() );
			}
			$id = $response->get_data();
			if ( ! is_string( $id ) || ! preg_match( '/^[A-Z0-9]{10,32}$/', $id ) ) {
				throw new \Exception( 'PayPal did not return a valid order.' );
			}
			WC()->session->set( 'wokiee_paypal_order', [ 'id' => $id, 'method' => $method, 'total' => $total ] );
		},
	] );
} );

add_action( 'woocommerce_store_api_checkout_update_order_from_request', function ( $order, $request ) {
	if ( ( $_SERVER['HTTP_X_WOKIEE_STOREFRONT'] ?? '' ) !== '1' ) {
		return;
	}
	$method = $request['payment_method'];
	if ( ! in_array( $method, [ 'ppcp', 'ppcp_card', 'ppcp_googlepay', 'ppcp_applepay' ], true ) ) {
		return;
	}
	$payment_data = array_column( (array) $request['payment_data'], 'value', 'key' );
	$bound = WC()->session->get( 'wokiee_paypal_order', [] );
	if ( empty( $bound['id'] ) || ( $bound['method'] ?? '' ) !== $method ||
		( $payment_data[ "{$method}_paypal_order_id" ] ?? '' ) !== $bound['id'] ||
		( $bound['total'] ?? '' ) !== (string) wc_add_number_precision( $order->get_total() ) ) {
		throw new \Automattic\WooCommerce\StoreApi\Exceptions\RouteException(
			'wokiee_paypal_approval_required', 'Approve your payment again after reviewing the order total.', 400
		);
	}
}, 10, 2 );
