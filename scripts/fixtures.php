<?php
// 仅用于本机集成测试，清理范围限定为本脚本创建并标记的记录。
require getenv( 'WORDPRESS_PATH' ) . '/wp-load.php';
$action = $argv[1] ?? '';
if ( 'create' === $action ) {
	$simple = new WC_Product_Simple();
	$simple->set_name( 'Wokiee integration simple' );
	$simple->set_slug( 'wokiee-integration-simple' );
	$simple->set_regular_price( '100' );
	$simple->set_status( 'publish' );
	$simple->update_meta_data( '_wokiee_test_fixture', '1' );
	$simple->save();

	$variable = new WC_Product_Variable();
	$variable->set_name( 'Wokiee integration variable' );
	$variable->set_slug( 'wokiee-integration-variable' );
	$attribute = new WC_Product_Attribute();
	$attribute->set_name( 'Size' );
	$attribute->set_options( [ 'S', 'M' ] );
	$attribute->set_visible( true );
	$attribute->set_variation( true );
	$variable->set_attributes( [ $attribute ] );
	$variable->update_meta_data( '_wokiee_test_fixture', '1' );
	$variable->save();
	$variations = [];
	foreach ( [ 'S' => '120', 'M' => '150' ] as $size => $price ) {
		$variation = new WC_Product_Variation();
		$variation->set_parent_id( $variable->get_id() );
		$variation->set_attributes( [ 'size' => $size ] );
		$variation->set_regular_price( $price );
		$variation->update_meta_data( '_wokiee_test_fixture', '1' );
		$variation->save();
		$variations[] = $variation->get_id();
	}
	WC_Product_Variable::sync( $variable->get_id() );
	$coupon = new WC_Coupon();
	$coupon->set_code( 'wokiee-test-' . wp_generate_password( 8, false ) );
	$coupon->set_discount_type( 'percent' );
	$coupon->set_amount( 10 );
	$coupon->update_meta_data( '_wokiee_test_fixture', '1' );
	$coupon->save();
	echo "\nFIXTURES=" . wp_json_encode( [
		'simple' => $simple->get_id(),
		'variable' => $variable->get_id(),
		'variations' => $variations,
		'coupon' => $coupon->get_id(),
		'code' => $coupon->get_code(),
	] ) . "\n";
} elseif ( 'cleanup' === $action ) {
	foreach ( array_slice( $argv, 2 ) as $id ) {
		$id = absint( $id );
		if ( '1' === get_post_meta( $id, '_wokiee_test_fixture', true ) ) {
			wp_delete_post( $id, true );
			echo "Deleted fixture {$id}\n";
		}
	}
}
