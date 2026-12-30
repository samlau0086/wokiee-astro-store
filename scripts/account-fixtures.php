<?php
// 仅供 verify-accounts.mjs 使用，严格限制为独立的验收数据。
$root = getenv( 'WORDPRESS_PATH' );
if ( ! $root || ! is_file( $root . '/wp-load.php' ) ) {
	throw new RuntimeException( '未配置 WORDPRESS_PATH。' );
}
require $root . '/wp-load.php';
$action = $argv[1] ?? '';
$email = $argv[2] ?? '';
if ( ! preg_match( '/^wokiee-account-test-[a-z0-9-]+@example\.test$/', $email ) ) {
	throw new RuntimeException( '仅允许操作账户验收用户。' );
}
$user = get_user_by( 'email', $email );
if ( ! $user ) {
	echo "{}";
	exit;
}
if ( $action === 'seed' ) {
	$customer = new WC_Customer( $user->ID );
	$customer->set_billing_first_name( 'Account' );
	$customer->set_billing_last_name( 'Tester' );
	$customer->set_billing_address_1( '100 Test Street' );
	$customer->set_billing_city( 'New York' );
	$customer->set_billing_state( 'NY' );
	$customer->set_billing_country( 'US' );
	$customer->set_billing_postcode( '10001' );
	$customer->set_billing_email( $email );
	$customer->save();
	$products = wc_get_products( [ 'limit' => 1, 'type' => 'simple', 'status' => 'publish', 'stock_status' => 'instock' ] );
	$order = wc_create_order( [ 'customer_id' => $user->ID, 'created_via' => 'wokiee-account-test' ] );
	if ( $products ) {
		$order->add_product( $products[0], 1 );
	}
	$order->set_address( $customer->get_billing(), 'billing' );
	$order->set_status( 'processing' );
	$order->update_meta_data( '_wokiee_account_test', $email );
	$order->update_meta_data( '_wokiee_tracking_carrier', 'Test carrier' );
	$order->update_meta_data( '_wokiee_tracking_number', 'TEST-ACCOUNT-123' );
	$order->update_meta_data( '_wokiee_tracking_url', 'https://example.test/tracking/TEST-ACCOUNT-123' );
	$order->calculate_totals();
	$order->save();
	echo wp_json_encode( [ 'userId' => $user->ID, 'orderId' => $order->get_id(), 'productId' => $products ? $products[0]->get_id() : 0 ] );
} elseif ( $action === 'tracking-email' ) {
	$billing_email = 'billing-' . $email;
	foreach ( wc_get_orders( [ 'customer_id' => $user->ID, 'limit' => -1, 'type' => 'shop_order' ] ) as $order ) {
		if ( $order->get_meta( '_wokiee_account_test' ) === $email ) {
			$order->set_billing_email( $billing_email );
			$order->save();
		}
	}
	echo wp_json_encode( [ 'email' => $billing_email ] );
} elseif ( $action === 'reset-key' ) {
	echo wp_json_encode( [ 'key' => get_password_reset_key( $user ), 'login' => $user->user_login ] );
} elseif ( $action === 'verification-key' ) {
	$key = wp_generate_password( 48, false, false );
	update_user_meta( $user->ID, '_wokiee_email_verification_token', wp_hash( $key ) );
	update_user_meta( $user->ID, '_wokiee_email_verification_expires', time() + DAY_IN_SECONDS );
	echo wp_json_encode( [ 'key' => $key, 'login' => $user->user_login ] );
} elseif ( $action === 'verify' ) {
	$customer = new WC_Customer( $user->ID );
	echo wp_json_encode( [ 'shipping' => $customer->get_shipping(), 'billing' => $customer->get_billing() ] );
} elseif ( $action === 'cleanup' ) {
	foreach ( wc_get_orders( [ 'customer_id' => $user->ID, 'limit' => -1, 'type' => 'shop_order' ] ) as $order ) {
		if ( $order->get_meta( '_wokiee_account_test' ) === $email ) {
			$order->delete( true );
		}
	}
	require_once ABSPATH . 'wp-admin/includes/user.php';
	wp_delete_user( $user->ID );
	echo '{"cleaned":true}';
}
