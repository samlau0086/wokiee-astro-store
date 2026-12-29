<?php
// 仅操作带本次随机标记的博客验收数据，避免触及后台文章和顾客评论。
$root = getenv( 'WORDPRESS_PATH' );
if ( ! $root || ! is_file( $root . '/wp-load.php' ) ) {
    throw new RuntimeException( '请配置 WORDPRESS_PATH。' );
}
require $root . '/wp-load.php';
$action = $argv[1] ?? '';
$tag = $argv[2] ?? '';
if ( ! preg_match( '/^[a-f0-9-]{36}$/', $tag ) ) {
    throw new RuntimeException( '需要验收数据的随机标记。' );
}
$posts = get_posts( [
    'post_type' => 'post', 'post_status' => [ 'publish', 'draft', 'private', 'trash' ],
    'meta_key' => '_wokiee_blog_test', 'meta_value' => $tag, 'posts_per_page' => -1,
] );
add_filter( 'pre_wp_mail', '__return_true' );
if ( 'create' === $action ) {
    $result = [];
    foreach ( [ 'public', 'draft', 'protected', 'closed' ] as $kind ) {
        $id = wp_insert_post( [
            'post_type' => 'post', 'post_status' => 'draft' === $kind ? 'draft' : 'publish',
            'post_password' => 'protected' === $kind ? wp_generate_password() : '',
            'post_title' => 'Blog verification ' . $kind,
            'post_name' => 'wokiee-blog-test-' . $tag . '-' . $kind,
            'post_content' => '<p>Blog integration verification content.</p>',
            'comment_status' => 'closed' === $kind ? 'closed' : 'open',
            'post_date' => '2020-01-01 00:00:00',
            'meta_input' => [ '_wokiee_blog_test' => $tag ],
        ], true );
        if ( is_wp_error( $id ) ) {
            throw new RuntimeException( $id->get_error_message() );
        }
        $result[$kind] = [ 'id' => $id, 'slug' => get_post_field( 'post_name', $id ) ];
    }
    echo wp_json_encode( $result );
} elseif ( 'inspect' === $action || 'approve' === $action ) {
    $result = [];
    foreach ( $posts as $post ) {
        $comments = get_comments( [ 'post_id' => $post->ID, 'status' => 'all' ] );
        foreach ( $comments as $comment ) {
            $result[] = [
                'id' => (int) $comment->comment_ID,
                'postId' => (int) $comment->comment_post_ID,
                'status' => $comment->comment_approved,
                'name' => $comment->comment_author, 'content' => $comment->comment_content,
            ];
            if ( 'approve' === $action ) {
                wp_set_comment_status( $comment, 'approve' );
            }
        }
    }
    echo wp_json_encode( $result );
} elseif ( 'cleanup' === $action ) {
    foreach ( $posts as $post ) {
        wp_delete_post( $post->ID, true );
    }
    $key = 'wokiee_blog_comment_' . md5( 'wokiee-blog-test-' . $tag . '@example.test' );
    delete_option( $key );
    wp_clear_scheduled_hook( 'wokiee_blog_release_comment_lock', [ $key ] );
    echo wp_json_encode( [ 'removed' => count( $posts ) ] );
} else {
    throw new RuntimeException( '未知验收操作。' );
}
