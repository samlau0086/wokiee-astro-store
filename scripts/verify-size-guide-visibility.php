<?php
// 临时创建独立商品与指南，验证游客可见性后清理本脚本创建的数据。
$wordpress_path = getenv( 'WORDPRESS_PATH' );
if ( ! $wordpress_path || ! is_file( $wordpress_path . '/wp-load.php' ) ) {
	throw new RuntimeException( '请设置 WORDPRESS_PATH。' );
}
require $wordpress_path . '/wp-load.php';
wp_set_current_user( 0 );
$product_id = 0;
$guide_id = 0;
try {
	$guide_id = wp_insert_post( [
		'post_type' => 'size_guide',
		'post_status' => 'publish',
		'post_title' => 'Size guide visibility test',
		'post_content' => '<p>Temporary guide content.</p>',
	], true );
	if ( is_wp_error( $guide_id ) ) {
		throw new RuntimeException( $guide_id->get_error_message() );
	}
	$product = new WC_Product_Simple();
	$product->set_name( 'Size guide visibility test' );
	$product->set_status( 'publish' );
	$product->set_regular_price( '1' );
	$product_id = $product->save();
	update_field( 'field_wokiee_size_guide', $guide_id, $product_id );
	$query = 'query($id: ID!) {
		product(id: $id, idType: DATABASE_ID) {
			... on SimpleProduct { productSizeGuide { sizeGuide { node { databaseId } } } }
		}
	}';
	foreach ( [ 'publish', 'draft', 'private', 'trash' ] as $status ) {
		wp_update_post( [ 'ID' => $guide_id, 'post_status' => $status ] );
		$result = graphql( [ 'query' => $query, 'variables' => [ 'id' => $product_id ] ] );
		if ( ! empty( $result['errors'] ) ) {
			throw new RuntimeException( wp_json_encode( $result['errors'] ) );
		}
		$resolved = $result['data']['product']['productSizeGuide']['sizeGuide']['node']['databaseId'] ?? null;
		if ( ( 'publish' === $status && (int) $resolved !== $guide_id ) || ( 'publish' !== $status && null !== $resolved ) ) {
			throw new RuntimeException( '游客可见性检查失败 ' . $status );
		}
		echo $status . ' 可见性检查通过' . PHP_EOL;
	}
} finally {
	if ( is_int( $product_id ) && $product_id > 0 ) {
		wp_delete_post( $product_id, true );
	}
	if ( is_int( $guide_id ) && $guide_id > 0 ) {
		wp_delete_post( $guide_id, true );
	}
}
