<?php
// 安装账户插件并启用 WooCommerce 原生账户注册，重复运行不会创建用户。
$root = getenv( 'WORDPRESS_PATH' );
if ( ! $root || ! is_file( $root . '/wp-load.php' ) ) {
	throw new RuntimeException( '请通过 WORDPRESS_PATH 指定 WordPress 根目录。' );
}
$source = __DIR__ . '/../wordpress/wokiee-account.php';
$target = $root . '/wp-content/mu-plugins/wokiee-account.php';
if ( ! is_dir( dirname( $target ) ) ) {
	mkdir( dirname( $target ), 0755, true );
}
if ( ! copy( $source, $target ) ) {
	throw new RuntimeException( '账户插件安装失败。' );
}
require $root . '/wp-load.php';
if ( ! function_exists( 'WC' ) ) {
	throw new RuntimeException( '请先启用 WooCommerce。' );
}
update_option( 'woocommerce_enable_myaccount_registration', 'yes' );
if ( ! get_option( 'wokiee_storefront_url' ) ) {
	add_option( 'wokiee_storefront_url', 'http://127.0.0.1:4322', '', false );
}
echo "账户插件已安装，账户注册已启用。\n";
