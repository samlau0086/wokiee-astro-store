<?php
// 使用与 ACF 后台 JSON 导入相同的 API，保留已导入配置和已有商品关联。
$wordpress_path = getenv( 'WORDPRESS_PATH' );
if ( ! $wordpress_path || ! is_file( $wordpress_path . '/wp-load.php' ) ) {
	throw new RuntimeException( '请通过 WORDPRESS_PATH 指定 WordPress 安装目录。' );
}
require $wordpress_path . '/wp-load.php';
if ( ! function_exists( 'acf_import_internal_post_type' ) || ! function_exists( 'graphql' ) || ! function_exists( 'register_graphql_acf_field_type' ) ) {
	throw new RuntimeException( '请先启用 ACF、WPGraphQL 和 WPGraphQL for ACF。' );
}
$lock = fopen( sys_get_temp_dir() . '/wokiee-size-guides-' . md5( ABSPATH ) . '.lock', 'c' );
if ( ! $lock || ! flock( $lock, LOCK_EX | LOCK_NB ) ) {
	throw new RuntimeException( '尺码指南安装正在运行。' );
}
$config = json_decode( file_get_contents( __DIR__ . '/../wordpress/acf-size-guides.json' ), true, 512, JSON_THROW_ON_ERROR );
foreach ( $config as $item ) {
	$type = acf_determine_internal_post_type( $item['key'] );
	if ( ! acf_get_internal_post_type_post( $item['key'], $type ) ) {
		$imported = acf_import_internal_post_type( $item, $type );
		if ( empty( $imported['ID'] ) ) {
			throw new RuntimeException( 'ACF 配置导入失败。' );
		}
	}
}
acf_get_internal_post_type_instance( 'acf-post-type' )->register_post_types();
if ( ! post_type_exists( 'size_guide' ) ) {
	throw new RuntimeException( '尺码指南内容类型未注册。' );
}
if ( in_array( '--sample', $argv ?? [], true ) ) {
	if ( ! function_exists( 'wc_get_product_id_by_sku' ) ) {
		throw new RuntimeException( '创建示例关联需要启用 WooCommerce。' );
	}
	$guide = get_page_by_path( 'sample-footwear-size-guide', OBJECT, 'size_guide' );
	if ( ! $guide ) {
		$content = '<!-- wp:paragraph --><p>Demonstration measurements only. Replace these values with verified measurements before selling this product.</p><!-- /wp:paragraph -->'
			. '<!-- wp:heading --><h2 class="wp-block-heading">Footwear size chart</h2><!-- /wp:heading -->'
			. '<!-- wp:table --><figure class="wp-block-table"><table><thead><tr><th>EU size</th><th>Foot length (cm)</th><th>Foot length (in)</th></tr></thead><tbody>';
		foreach ( [ [ 36, '23.0', '9.06' ], [ 37, '23.5', '9.25' ], [ 38, '24.0', '9.45' ], [ 39, '24.5', '9.65' ], [ 40, '25.0', '9.84' ], [ 41, '25.5', '10.04' ] ] as $row ) {
			$content .= '<tr><td>' . implode( '</td><td>', $row ) . '</td></tr>';
		}
		$content .= '</tbody></table></figure><!-- /wp:table -->'
			. '<!-- wp:heading --><h2 class="wp-block-heading">How to measure</h2><!-- /wp:heading -->'
			. '<!-- wp:paragraph --><p>Stand on a sheet of paper with your heel against a wall. Mark your longest toe and measure from the wall to the mark. Measure both feet and use the longer measurement.</p><!-- /wp:paragraph -->';
		$id = wp_insert_post( [
			'post_type' => 'size_guide',
			'post_status' => 'publish',
			'post_title' => 'Footwear Size Guide (Sample)',
			'post_name' => 'sample-footwear-size-guide',
			'post_content' => $content,
			'meta_input' => [ '_wokiee_sample_size_guide' => '1' ],
		], true );
		if ( is_wp_error( $id ) ) {
			throw new RuntimeException( $id->get_error_message() );
		}
		$guide = get_post( $id );
	}
	if ( '1' !== get_post_meta( $guide->ID, '_wokiee_sample_size_guide', true ) ) {
		throw new RuntimeException( '示例指南地址已被其他内容使用。' );
	}
	foreach ( [ 'WOKIEE-SAMPLE-COLOR-SIZE-SNEAKERS', 'WOKIEE-SAMPLE-GALLERY-SNEAKERS' ] as $sku ) {
		$product_id = wc_get_product_id_by_sku( $sku );
		if ( $product_id && ! get_post_meta( $product_id, 'size_guide', true ) ) {
			update_field( 'field_wokiee_size_guide', $guide->ID, $product_id );
		}
	}
	echo '示例指南 ID ' . $guide->ID . PHP_EOL;
}
echo '尺码指南配置安装完成，已有配置与商品关联已保留。' . PHP_EOL;
