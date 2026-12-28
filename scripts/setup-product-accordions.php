<?php
// 使用 ACF 导入 API 安装字段组，保留已存在的配置和商品内容。
$wordpress_path = getenv( 'WORDPRESS_PATH' );
if ( ! $wordpress_path || ! is_file( $wordpress_path . '/wp-load.php' ) ) {
	throw new RuntimeException( '请通过 WORDPRESS_PATH 指定 WordPress 安装目录。' );
}
require $wordpress_path . '/wp-load.php';
if ( ! function_exists( 'acf_import_internal_post_type' ) || ! function_exists( 'register_graphql_acf_field_type' ) ) {
	throw new RuntimeException( '请先启用 ACF Pro、WPGraphQL 和 WPGraphQL for ACF。' );
}
$config = json_decode( file_get_contents( __DIR__ . '/../wordpress/acf-product-accordions.json' ), true, 512, JSON_THROW_ON_ERROR );
foreach ( $config as $item ) {
	$type = acf_determine_internal_post_type( $item['key'] );
	if ( ! acf_get_internal_post_type_post( $item['key'], $type ) ) {
		$imported = acf_import_internal_post_type( $item, $type );
		if ( empty( $imported['ID'] ) ) {
			throw new RuntimeException( 'ACF 配置导入失败。' );
		}
	}
}
echo '商品信息字段配置已安装，已有配置和商品内容已保留。' . PHP_EOL;
