<?php
// 为本地验收创建示例商品。再次运行会复用已创建的商品和图片。
$wordpress_path = getenv( 'WORDPRESS_PATH' );
if ( ! $wordpress_path || ! is_file( $wordpress_path . '/wp-load.php' ) ) {
	throw new RuntimeException( '请通过 WORDPRESS_PATH 指定 WordPress 安装目录。' );
}
require $wordpress_path . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/file.php';
require_once ABSPATH . 'wp-admin/includes/media.php';
require_once ABSPATH . 'wp-admin/includes/image.php';
if ( ! class_exists( 'WooCommerce' ) ) {
	throw new RuntimeException( '请先启用 WooCommerce。' );
}
$lock = fopen( sys_get_temp_dir() . '/wokiee-samples-' . md5( ABSPATH ) . '.lock', 'c' );
if ( ! $lock || ! flock( $lock, LOCK_EX | LOCK_NB ) ) {
	throw new RuntimeException( '另一个示例商品导入任务正在运行，请稍后重试。' );
}

$samples = [
	[ 'key' => 'cotton-tee', 'name' => 'Everyday Cotton T-Shirt', 'category' => 'Tops', 'category_slug' => 'sample-tops', 'price' => '129', 'photo' => '1521572163474-6864f9cf17ab', 'description' => 'A classic crew neck with a relaxed fit, easy to wear on its own or layered.', 'sizes' => [ 'S' => '129', 'M' => '129', 'L' => '139' ] ],
	[ 'key' => 'leather-jacket', 'name' => 'Classic Moto Jacket', 'category' => 'Tops', 'category_slug' => 'sample-tops', 'price' => '699', 'sale' => '559', 'photo' => '1551028719-00167b16eac5', 'description' => 'A clean collar and zip-front design pair easily with denim or casual trousers.' ],
	[ 'key' => 'denim-jeans', 'name' => 'Classic Straight-Leg Jeans', 'category' => 'Bottoms', 'category_slug' => 'sample-bottoms', 'price' => '269', 'photo' => '1542272604-787c3835535d', 'description' => 'A straight-leg silhouette made for easy everyday outfits.', 'sizes' => [ '28' => '269', '30' => '279', '32' => '289' ], 'unavailable_size' => '32' ],
	[ 'key' => 'red-sneakers', 'name' => 'Red Everyday Sneakers', 'category' => 'Shoes', 'category_slug' => 'sample-shoes', 'price' => '399', 'sale' => '299', 'photo' => '1542291026-7eec264c27ff', 'description' => 'A bold red colorway brings a pop of color to an athletic silhouette.' ],
	[ 'key' => 'casual-sneakers', 'name' => 'City Casual Sneakers', 'category' => 'Shoes', 'category_slug' => 'sample-shoes', 'price' => '359', 'photo' => '1491553895911-0055eca6402d', 'description' => 'Relaxed sneakers for weekends and everyday wear.' ],
	[ 'key' => 'shoulder-bag', 'name' => 'Minimal Chain Shoulder Bag', 'category' => 'Accessories', 'category_slug' => 'sample-accessories', 'price' => '459', 'photo' => '1548036328-c9fa89d128fa', 'description' => 'A compact silhouette with a chain strap for days on the go.' ],
	[ 'key' => 'minimal-watch', 'name' => 'Minimal Round-Dial Watch', 'category' => 'Accessories', 'category_slug' => 'sample-accessories', 'price' => '599', 'photo' => '1523275335684-37898b6baf30', 'description' => 'A clean round dial that works well with everyday and work outfits.' ],
	[ 'key' => 'sunglasses', 'name' => 'Retro Sunglasses', 'category' => 'Accessories', 'category_slug' => 'sample-accessories', 'price' => '199', 'photo' => '1511499767150-a48a237f0083', 'description' => 'A retro frame adds an easy finishing touch to a sunny-day look.', 'out_of_stock' => true ],
];

// 演示属性仅用于筛选验收，不代表图片所示实物的规格。
$sample_attributes = [
	'cotton-tee' => [ 'Color' => [ 'White' ], 'Material' => [ 'Cotton' ], 'Style' => [ 'Casual', 'Everyday' ] ],
	'leather-jacket' => [ 'Color' => [ 'Black' ], 'Material' => [ 'Faux leather' ], 'Style' => [ 'Casual', 'Streetwear' ] ],
	'denim-jeans' => [ 'Color' => [ 'Blue' ], 'Material' => [ 'Denim', 'Cotton' ], 'Style' => [ 'Casual', 'Everyday' ], 'Fit' => [ 'Straight leg' ] ],
	'red-sneakers' => [ 'Color' => [ 'Red' ], 'Material' => [ 'Mesh', 'Rubber' ], 'Style' => [ 'Sport', 'Casual' ] ],
	'casual-sneakers' => [ 'Color' => [ 'Black' ], 'Material' => [ 'Textile', 'Rubber' ], 'Style' => [ 'Casual', 'Everyday' ] ],
	'shoulder-bag' => [ 'Color' => [ 'Black' ], 'Material' => [ 'Faux leather' ], 'Style' => [ 'Minimal', 'Everyday' ], 'Product type' => [ 'Bag' ] ],
	'minimal-watch' => [ 'Color' => [ 'Silver' ], 'Material' => [ 'Stainless steel' ], 'Style' => [ 'Minimal', 'Everyday' ], 'Product type' => [ 'Watch' ], 'Movement' => [ 'Quartz' ], 'Strap material' => [ 'Leather' ] ],
	'sunglasses' => [ 'Color' => [ 'Black' ], 'Material' => [ 'Acetate' ], 'Style' => [ 'Retro', 'Everyday' ], 'Product type' => [ 'Sunglasses' ] ],
];

function add_sample_attributes( $product, $definitions ) {
	$attributes = $product->get_attributes();
	foreach ( $definitions as $name => $options ) {
		$key = sanitize_title( $name );
		if ( isset( $attributes[ $key ] ) || isset( $attributes[ 'pa_' . $key ] ) ) {
			continue;
		}
		$attribute = new WC_Product_Attribute();
		$attribute->set_name( $name );
		$attribute->set_options( $options );
		$attribute->set_position( count( $attributes ) );
		$attribute->set_visible( true );
		$attribute->set_variation( false );
		$attributes[ $key ] = $attribute;
	}
	$product->set_attributes( $attributes );
}

function sample_image( $photo, $name ) {
	$existing = get_posts( [
		'post_type' => 'attachment',
		'post_status' => 'inherit',
		'meta_key' => '_wokiee_sample_photo',
		'meta_value' => $photo,
		'posts_per_page' => 1,
		'fields' => 'ids',
	] );
	if ( $existing ) {
		return $existing[0];
	}
	$url = 'https://images.unsplash.com/photo-' . $photo . '?auto=format&fit=crop&w=1000&q=85';
	$temporary = download_url( $url, 60 );
	if ( is_wp_error( $temporary ) ) {
		throw new RuntimeException( $temporary->get_error_message() );
	}
	$id = media_handle_sideload( [
		'name' => 'wokiee-sample-' . $photo . '.jpg',
		'tmp_name' => $temporary,
	], 0, $name );
	if ( is_wp_error( $id ) ) {
		@unlink( $temporary );
		throw new RuntimeException( $id->get_error_message() );
	}
	update_post_meta( $id, '_wokiee_sample_photo', $photo );
	update_post_meta( $id, '_wp_attachment_image_alt', $name . '商品示意图' );
	update_post_meta( $id, '_wokiee_sample_source', $url );
	wp_update_post( [
		'ID' => $id,
		'post_content' => 'Unsplash 商品示意图。来源 ' . $url,
	] );
	return $id;
}

$results = [];
foreach ( $samples as $sample ) {
	$sku = 'WOKIEE-SAMPLE-' . strtoupper( $sample['key'] );
	$existing_id = wc_get_product_id_by_sku( $sku );
	if ( $existing_id ) {
		if ( '1' !== get_post_meta( $existing_id, '_wokiee_sample_product', true ) ) {
			throw new RuntimeException( 'SKU 已被其他商品使用 ' . $sku );
		}
		if ( 'publish' === get_post_status( $existing_id ) ) {
			if ( in_array( '--add-attributes', $argv, true ) ) {
				$product = wc_get_product( $existing_id );
				add_sample_attributes( $product, $sample_attributes[ $sample['key'] ] );
				$product->save();
			}
			if ( in_array( '--refresh-copy', $argv, true ) ) {
				$product = wc_get_product( $existing_id );
				$product->set_name( $sample['name'] . ' (Sample)' );
				$product->set_description( '<p>' . $sample['description'] . '</p><p>This product is a store demo sample for visual and feature review. Images are illustrative and no fulfillment is offered.</p>' );
				$product->set_short_description( 'Store demo sample product.' );
				$product->save();
				$term = get_term_by( 'slug', $sample['category_slug'], 'product_cat' );
				if ( $term && $term->name !== $sample['category'] ) {
					wp_update_term( $term->term_id, 'product_cat', [ 'name' => $sample['category'] ] );
				}
			}
			$results[] = [ 'id' => $existing_id, 'sku' => $sku, 'result' => in_array( '--add-attributes', $argv, true ) ? 'attributes-added' : 'existing' ];
			continue;
		}
	}
	$image_id = sample_image( $sample['photo'], $sample['name'] );
	$term = term_exists( $sample['category_slug'], 'product_cat' );
	if ( ! $term ) {
		$term = wp_insert_term( $sample['category'], 'product_cat', [ 'slug' => $sample['category_slug'] ] );
	}
	if ( is_wp_error( $term ) ) {
		throw new RuntimeException( $term->get_error_message() );
	}
	$category_id = (int) $term['term_id'];
	if ( ! get_term_meta( $category_id, 'thumbnail_id', true ) ) {
		update_term_meta( $category_id, 'thumbnail_id', $image_id );
	}
	$product = $existing_id ? wc_get_product( $existing_id ) : ( isset( $sample['sizes'] ) ? new WC_Product_Variable() : new WC_Product_Simple() );
	$product->set_name( $sample['name'] . '（示例）' );
	$product->set_slug( 'sample-' . $sample['key'] );
	$product->set_sku( $sku );
	// 先保存草稿，图片与规格全部完成后才发布。
	$product->set_status( 'draft' );
	$product->set_description( '<p>' . $sample['description'] . '</p><p>此商品仅用于店铺功能与视觉验收，图片为示意图，无实际履约承诺。</p>' );
	$product->set_short_description( '店铺验收示例商品。' );
	$product->set_category_ids( [ $category_id ] );
	$product->set_image_id( $image_id );
	$product->set_manage_stock( true );
	$product->set_stock_quantity( empty( $sample['out_of_stock'] ) ? 25 : 0 );
	$product->set_stock_status( empty( $sample['out_of_stock'] ) ? 'instock' : 'outofstock' );
	$product->update_meta_data( '_wokiee_sample_product', '1' );
	if ( isset( $sample['sizes'] ) ) {
		$attribute = new WC_Product_Attribute();
		$attribute->set_name( 'Size' );
		$attribute->set_options( array_map( 'strval', array_keys( $sample['sizes'] ) ) );
		$attribute->set_visible( true );
		$attribute->set_variation( true );
		$product->set_attributes( [ $attribute ] );
		$product->set_manage_stock( false );
	} else {
		$product->set_regular_price( $sample['price'] );
		$product->set_sale_price( $sample['sale'] ?? '' );
	}
	add_sample_attributes( $product, $sample_attributes[ $sample['key'] ] );
	$product->save();
	$existing_variations = [];
	if ( $product instanceof WC_Product_Variable ) {
		foreach ( $product->get_children() as $variation_id ) {
			$child = wc_get_product( $variation_id );
			$existing_variations[ $child->get_attribute( 'size' ) ] = $child;
		}
	}
	foreach ( $sample['sizes'] ?? [] as $size => $price ) {
		$variation = $existing_variations[ (string) $size ] ?? new WC_Product_Variation();
		$variation->set_parent_id( $product->get_id() );
		$variation->set_attributes( [ 'size' => (string) $size ] );
		$variation->set_regular_price( $price );
		$variation->set_manage_stock( true );
		$available = (string) $size !== ( $sample['unavailable_size'] ?? '' );
		$variation->set_stock_quantity( $available ? 10 : 0 );
		$variation->set_stock_status( $available ? 'instock' : 'outofstock' );
		$variation->update_meta_data( '_wokiee_sample_product', '1' );
		$variation->save();
	}
	if ( $product instanceof WC_Product_Variable ) {
		WC_Product_Variable::sync( $product->get_id() );
		$product = wc_get_product( $product->get_id() );
	}
	$product->set_status( 'publish' );
	$product->save();
	$results[] = [ 'id' => $product->get_id(), 'sku' => $sku, 'result' => 'created' ];
}
echo wp_json_encode( $results, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ) . PHP_EOL;
