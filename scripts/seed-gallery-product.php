<?php
// 新建独立的图片变体验收商品，复用媒体库中的鞋类图片及其局部裁切。
$wordpress_path = getenv( 'WORDPRESS_PATH' );
if ( ! $wordpress_path || ! is_file( $wordpress_path . '/wp-load.php' ) ) {
	throw new RuntimeException( '请通过 WORDPRESS_PATH 指定 WordPress 安装目录。' );
}
require $wordpress_path . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/image.php';
if ( ! class_exists( 'WooCommerce' ) ) {
	throw new RuntimeException( '请先启用 WooCommerce。' );
}
$lock = fopen( sys_get_temp_dir() . '/wokiee-gallery-sample-' . md5( ABSPATH ) . '.lock', 'c' );
if ( ! $lock || ! flock( $lock, LOCK_EX | LOCK_NB ) ) {
	throw new RuntimeException( '图片变体示例正在导入，请稍后重试。' );
}

function gallery_detail_image( $source_id, $view, $color ) {
	$key = $source_id . ':' . $view;
	$existing = get_posts( [
		'post_type' => 'attachment',
		'post_status' => 'inherit',
		'meta_key' => '_wokiee_gallery_crop',
		'meta_value' => $key,
		'posts_per_page' => 1,
		'fields' => 'ids',
	] );
	if ( $existing && is_file( get_attached_file( $existing[0] ) ) ) {
		return (int) $existing[0];
	}
	$editor = wp_get_image_editor( get_attached_file( $source_id ) );
	if ( is_wp_error( $editor ) ) {
		throw new RuntimeException( $editor->get_error_message() );
	}
	$size = $editor->get_size();
	$edge = (int) floor( min( $size['width'], $size['height'] ) * ( 'detail' === $view ? 0.72 : 0.5 ) );
	$result = $editor->crop(
		(int) floor( ( $size['width'] - $edge ) / 2 ),
		(int) floor( ( $size['height'] - $edge ) / 2 ),
		$edge, $edge, min( 800, $edge ), min( 800, $edge ), false
	);
	if ( is_wp_error( $result ) ) {
		throw new RuntimeException( $result->get_error_message() );
	}
	$uploads = wp_upload_dir();
	if ( $uploads['error'] ) {
		throw new RuntimeException( $uploads['error'] );
	}
	$filename = wp_unique_filename( $uploads['path'], 'sample-sneaker-' . strtolower( $color ) . '-' . $view . '.jpg' );
	$saved = $editor->save( $uploads['path'] . '/' . $filename, 'image/jpeg' );
	if ( is_wp_error( $saved ) ) {
		throw new RuntimeException( $saved->get_error_message() );
	}
	$id = wp_insert_attachment( [
		'post_mime_type' => $saved['mime-type'],
		'post_title' => $color . ' sneaker ' . $view . ' (Sample)',
		'post_content' => 'Demo detail crop of existing sample media attachment ' . $source_id . '.',
		'post_status' => 'inherit',
		'meta_input' => [
			'_wokiee_gallery_crop' => $key,
			'_wp_attachment_image_alt' => $color . ' sneaker ' . $view,
		],
	], $saved['path'], 0, true );
	if ( is_wp_error( $id ) ) {
		throw new RuntimeException( $id->get_error_message() );
	}
	wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, $saved['path'] ) );
	return $id;
}

$sku = 'WOKIEE-SAMPLE-GALLERY-SNEAKERS';
$existing_id = wc_get_product_id_by_sku( $sku );
if ( $existing_id ) {
	if ( '1' !== get_post_meta( $existing_id, '_wokiee_gallery_sample', true ) ) {
		throw new RuntimeException( '示例 SKU 已被其他商品使用。' );
	}
	if ( 'publish' === get_post_status( $existing_id ) ) {
		echo wp_json_encode( [ 'id' => $existing_id, 'result' => 'existing' ] ) . PHP_EOL;
		exit;
	}
}

$category = get_term_by( 'slug', 'sample-shoes', 'product_cat' );
if ( ! $category ) {
	throw new RuntimeException( '请先导入现有鞋类示例商品。' );
}
$definitions = [
	[ 'color' => 'Red', 'source' => 'WOKIEE-SAMPLE-RED-SNEAKERS', 'price' => '299' ],
	[ 'color' => 'Black', 'source' => 'WOKIEE-SAMPLE-CASUAL-SNEAKERS', 'price' => '359' ],
];
foreach ( $definitions as &$definition ) {
	$source = wc_get_product( wc_get_product_id_by_sku( $definition['source'] ) );
	if ( ! $source || ! is_file( get_attached_file( $source->get_image_id() ) ) ) {
		throw new RuntimeException( '找不到示例鞋类的本地图片。' );
	}
	$definition['images'] = [
		$source->get_image_id(),
		gallery_detail_image( $source->get_image_id(), 'detail', $definition['color'] ),
		gallery_detail_image( $source->get_image_id(), 'closeup', $definition['color'] ),
	];
}
unset( $definition );

$product = $existing_id ? wc_get_product( $existing_id ) : new WC_Product_Variable();
$product->set_status( 'draft' );
$product->set_name( 'Sneaker Edit (Sample)' );
$product->set_slug( 'sample-gallery-sneakers' );
$product->set_sku( $sku );
$product->set_description( '<p>Choose a color using the image thumbnails to explore its own photo gallery.</p><p>This is a store demo for variation images and gallery behavior. Photos are reused from existing sample sneakers; extra gallery images are detail crops. No fulfillment is offered.</p>' );
$product->set_short_description( 'Image variation and gallery demo.' );
$product->set_category_ids( [ (int) $category->term_id ] );
$product->set_image_id( $definitions[0]['images'][0] );
$product->set_gallery_image_ids( array_merge( array_slice( $definitions[0]['images'], 1 ), $definitions[1]['images'] ) );
$product->set_manage_stock( false );
$product->update_meta_data( '_wokiee_sample_product', '1' );
$product->update_meta_data( '_wokiee_gallery_sample', '1' );
$attributes = [];
foreach ( [ 'Color' => [ 'Red', 'Black' ], 'Material' => [ 'Rubber' ], 'Style' => [ 'Casual' ] ] as $name => $options ) {
	$attribute = new WC_Product_Attribute();
	$attribute->set_name( $name );
	$attribute->set_options( $options );
	$attribute->set_position( count( $attributes ) );
	$attribute->set_visible( true );
	$attribute->set_variation( 'Color' === $name );
	$attributes[] = $attribute;
}
$product->set_attributes( $attributes );
$product->save();
$results = [];
foreach ( $definitions as $index => $definition ) {
	$variation_sku = $sku . '-' . strtoupper( $definition['color'] );
	$variation_id = wc_get_product_id_by_sku( $variation_sku );
	if ( $variation_id && '1' !== get_post_meta( $variation_id, '_wokiee_gallery_sample', true ) ) {
		throw new RuntimeException( '变体 SKU 已被其他商品使用。' );
	}
	$variation = $variation_id ? wc_get_product( $variation_id ) : new WC_Product_Variation();
	$variation->set_parent_id( $product->get_id() );
	$variation->set_status( 'publish' );
	$variation->set_sku( $variation_sku );
	$variation->set_menu_order( $index );
	$variation->set_attributes( [ 'color' => $definition['color'] ] );
	$variation->set_regular_price( $definition['price'] );
	$variation->set_manage_stock( true );
	$variation->set_stock_quantity( 12 );
	$variation->set_stock_status( 'instock' );
	$variation->set_image_id( $definition['images'][0] );
	$variation->set_gallery_image_ids( array_slice( $definition['images'], 1 ) );
	$variation->update_meta_data( '_wokiee_sample_product', '1' );
	$variation->update_meta_data( '_wokiee_gallery_sample', '1' );
	$variation->save();
	$results[] = [ 'id' => $variation->get_id(), 'color' => $definition['color'], 'images' => $definition['images'] ];
}
WC_Product_Variable::sync( $product->get_id() );
$product = wc_get_product( $product->get_id() );
$product->set_status( 'publish' );
$product->save();
echo wp_json_encode( [
	'id' => $product->get_id(),
	'slug' => $product->get_slug(),
	'variations' => $results,
], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE ) . PHP_EOL;
