<?php
// 图片选项与文字选项的组合验收商品，复用现有图片变体示例的媒体。
$wordpress_path = getenv( 'WORDPRESS_PATH' );
if ( ! $wordpress_path || ! is_file( $wordpress_path . '/wp-load.php' ) ) {
	throw new RuntimeException( '请通过 WORDPRESS_PATH 指定 WordPress 安装目录。' );
}
require $wordpress_path . '/wp-load.php';
if ( ! class_exists( 'WooCommerce' ) ) {
	throw new RuntimeException( '请先启用 WooCommerce。' );
}
$lock = fopen( sys_get_temp_dir() . '/wokiee-mixed-sample-' . md5( ABSPATH ) . '.lock', 'c' );
if ( ! $lock || ! flock( $lock, LOCK_EX | LOCK_NB ) ) {
	throw new RuntimeException( '组合变体示例正在导入。' );
}
$sku = 'WOKIEE-SAMPLE-COLOR-SIZE-SNEAKERS';
$existing_id = wc_get_product_id_by_sku( $sku );
if ( $existing_id ) {
	$existing = wc_get_product( $existing_id );
	if ( '1' !== $existing->get_meta( '_wokiee_mixed_sample' ) || ! $existing instanceof WC_Product_Variable ) {
		throw new RuntimeException( '示例 SKU 已被其他商品使用。' );
	}
	if ( 'publish' === $existing->get_status() ) {
		echo wp_json_encode( [ 'id' => $existing_id, 'result' => 'existing' ] ) . PHP_EOL;
		exit;
	}
}
$colors = [];
foreach ( [ 'Red' => '299', 'Black' => '359' ] as $color => $price ) {
	$source = wc_get_product( wc_get_product_id_by_sku( 'WOKIEE-SAMPLE-GALLERY-SNEAKERS-' . strtoupper( $color ) ) );
	if ( ! $source instanceof WC_Product_Variation ) {
		throw new RuntimeException( '请先创建图片变体示例 sample-gallery-sneakers。' );
	}
	$images = array_merge( [ $source->get_image_id( 'edit' ) ], $source->get_gallery_image_ids() );
	if ( count( $images ) < 3 ) {
		throw new RuntimeException( '源颜色变体的图库不完整。' );
	}
	foreach ( $images as $image_id ) {
		if ( ! $image_id || ! is_file( get_attached_file( $image_id ) ) ) {
			throw new RuntimeException( '找不到源变体的本地图片。' );
		}
	}
	$colors[ $color ] = [ 'price' => $price, 'images' => $images ];
}
$category = get_term_by( 'slug', 'sample-variations', 'product_cat' );
if ( ! $category ) {
	$created = wp_insert_term( 'Variation Samples', 'product_cat', [
		'slug' => 'sample-variations',
		'description' => 'Sample products with image and text options.',
	] );
	if ( is_wp_error( $created ) ) {
		throw new RuntimeException( $created->get_error_message() );
	}
	$category = get_term( $created['term_id'], 'product_cat' );
}
$product = $existing_id ? wc_get_product( $existing_id ) : new WC_Product_Variable();
$product->set_name( 'Sneaker Fit (Sample)' );
$product->set_slug( 'sample-color-size-sneakers' );
$product->set_sku( $sku );
$product->set_status( 'draft' );
$product->set_description( '<p>Choose a color, then select your EU size.</p><p>Sample product for testing color galleries and independent text size options. Black / 40 is sold out. Size 41 costs 20 more. Photos and detail crops are reused from the existing sample sneakers.</p>' );
$product->set_short_description( 'Two colors and six EU sizes.' );
$product->set_category_ids( [ (int) $category->term_id ] );
$product->set_image_id( $colors['Red']['images'][0] );
$product->set_gallery_image_ids( array_merge( array_slice( $colors['Red']['images'], 1 ), $colors['Black']['images'] ) );
$product->set_manage_stock( false );
$product->update_meta_data( '_wokiee_sample_product', '1' );
$product->update_meta_data( '_wokiee_mixed_sample', '1' );
$sizes = [ '36', '37', '38', '39', '40', '41' ];
$attributes = [];
foreach ( [ 'Color' => array_keys( $colors ), 'Size' => $sizes ] as $name => $options ) {
	$attribute = new WC_Product_Attribute();
	$attribute->set_name( $name );
	$attribute->set_options( $options );
	$attribute->set_visible( true );
	$attribute->set_variation( true );
	$attribute->set_position( count( $attributes ) );
	$attributes[] = $attribute;
}
$product->set_attributes( $attributes );
$product->save();
$results = [];
foreach ( $colors as $color => $definition ) {
	foreach ( $sizes as $size ) {
		$variation_sku = $sku . '-' . strtoupper( $color ) . '-' . $size;
		$variation_id = wc_get_product_id_by_sku( $variation_sku );
		$variation = $variation_id ? wc_get_product( $variation_id ) : new WC_Product_Variation();
		if ( $variation_id && ( ! $variation instanceof WC_Product_Variation || '1' !== $variation->get_meta( '_wokiee_mixed_sample' ) || $variation->get_parent_id() !== $product->get_id() ) ) {
			throw new RuntimeException( '变体 SKU 已被其他商品使用。' );
		}
		$sold_out = 'Black' === $color && '40' === $size;
		$variation->set_parent_id( $product->get_id() );
		$variation->set_status( 'publish' );
		$variation->set_sku( $variation_sku );
		$variation->set_menu_order( count( $results ) );
		$variation->set_attributes( [ 'color' => $color, 'size' => $size ] );
		$variation->set_regular_price( (string) ( (int) $definition['price'] + ( '41' === $size ? 20 : 0 ) ) );
		$variation->set_manage_stock( true );
		$variation->set_stock_quantity( $sold_out ? 0 : 12 );
		$variation->set_stock_status( $sold_out ? 'outofstock' : 'instock' );
		// 每种颜色仅在 36 码组合上保存一套图库，其余尺码组合保持空图库。
		$variation->set_image_id( '36' === $size ? $definition['images'][0] : 0 );
		$variation->set_gallery_image_ids( '36' === $size ? array_slice( $definition['images'], 1 ) : [] );
		$variation->update_meta_data( '_wokiee_sample_product', '1' );
		$variation->update_meta_data( '_wokiee_mixed_sample', '1' );
		$variation->save();
		$results[] = [ 'id' => $variation->get_id(), 'color' => $color, 'size' => $size, 'gallery' => $variation->get_gallery_image_ids() ];
	}
}
WC_Product_Variable::sync( $product->get_id() );
$product = wc_get_product( $product->get_id() );
$product->set_status( 'publish' );
$product->save();
echo wp_json_encode( [ 'id' => $product->get_id(), 'slug' => $product->get_slug(), 'variations' => $results ], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE ) . PHP_EOL;
