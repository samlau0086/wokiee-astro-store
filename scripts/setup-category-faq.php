<?php
// 使用 ACF 原生导入 API 安装类目 FAQ，重复运行保留已有配置及内容。
$wordpress_path = getenv( 'WORDPRESS_PATH' );
if ( ! $wordpress_path || ! is_file( $wordpress_path . '/wp-load.php' ) ) {
	throw new RuntimeException( '请通过 WORDPRESS_PATH 指定 WordPress 安装目录。' );
}
require $wordpress_path . '/wp-load.php';
if ( ! function_exists( 'acf_import_internal_post_type' ) || ! function_exists( 'register_graphql_acf_field_type' ) || ! acf_get_field_type( 'repeater' ) ) {
	throw new RuntimeException( '请先启用 ACF Pro、WPGraphQL 和 WPGraphQL for ACF。' );
}
$config = json_decode( file_get_contents( __DIR__ . '/../wordpress/acf-category-faq.json' ), true, 512, JSON_THROW_ON_ERROR );
foreach ( $config as $item ) {
	$type = acf_determine_internal_post_type( $item['key'] );
	if ( ! acf_get_internal_post_type_post( $item['key'], $type ) ) {
		$imported = acf_import_internal_post_type( $item, $type );
		if ( empty( $imported['ID'] ) ) {
			throw new RuntimeException( '类目 FAQ 配置导入失败。' );
		}
	}
}
echo '类目 FAQ 字段配置已安装，已有配置及内容已保留。' . PHP_EOL;
