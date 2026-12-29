<?php
/**
 * Plugin Name: Wokiee Blog Comments
 * Description: 店面文章评论的公开读取与待审核提交。
 */
defined( 'ABSPATH' ) || exit;

add_action( 'rest_api_init', function () {
    register_rest_route( 'wokiee/v1', '/blog/(?P<id>\d+)/comments', [
        [
            'methods' => 'GET',
            'permission_callback' => '__return_true',
            'callback' => 'wokiee_blog_comments',
        ],
        [
            'methods' => 'POST',
            'permission_callback' => '__return_true',
            'callback' => 'wokiee_blog_submit_comment',
        ],
    ] );
} );

function wokiee_blog_public_post( $id ) {
    $post = get_post( $id );
    return $post && 'post' === $post->post_type && 'publish' === $post->post_status && '' === $post->post_password ? $post : null;
}

function wokiee_blog_comments( $request ) {
    $post = wokiee_blog_public_post( (int) $request['id'] );
    if ( ! $post ) {
        return new WP_Error( 'not_found', 'Article not found.', [ 'status' => 404 ] );
    }
    $query = [ 'post_id' => $post->ID, 'status' => 'approve', 'type' => 'comment' ];
    $count = (int) get_comments( array_merge( $query, [ 'count' => true ] ) );
    $pages = max( 1, (int) ceil( $count / 10 ) );
    $page = min( $pages, max( 1, (int) $request->get_param( 'page' ) ) );
    $comments = get_comments( array_merge( $query, [
        'number' => 10, 'offset' => ( $page - 1 ) * 10, 'orderby' => 'comment_date_gmt', 'order' => 'ASC',
    ] ) );
    $response = new WP_REST_Response( [
        'comments' => array_map( function ( $comment ) {
            return [
                'id' => (int) $comment->comment_ID,
                'name' => wp_strip_all_tags( $comment->comment_author ),
                'content' => wpautop( wp_kses_post( $comment->comment_content ) ),
                'date' => str_replace( ' ', 'T', $comment->comment_date_gmt ),
            ];
        }, $comments ),
        'count' => $count, 'page' => $page, 'pages' => $pages,
        'open' => comments_open( $post ),
        'requiresLogin' => (bool) get_option( 'comment_registration' ) && ! is_user_logged_in(),
    ] );
    $response->header( 'Cache-Control', 'private, no-store' );
    return $response;
}

function wokiee_blog_submit_comment( $request ) {
    $post = wokiee_blog_public_post( (int) $request['id'] );
    if ( ! $post ) {
        return new WP_Error( 'not_found', 'Article not found.', [ 'status' => 404 ] );
    }
    $data = $request->get_json_params();
    foreach ( [ 'name', 'email', 'comment' ] as $field ) {
        if ( ! isset( $data[$field] ) || ! is_string( $data[$field] ) ) {
            return new WP_Error( 'invalid', 'Please check your name, email and comment.', [ 'status' => 400 ] );
        }
    }
    $name = sanitize_text_field( $data['name'] );
    $email = sanitize_email( $data['email'] );
    $content = trim( wp_strip_all_tags( $data['comment'] ) );
    if ( '' === $name || strlen( $name ) > 400 || ! is_email( $email ) || strlen( $email ) > 254 || '' === $content || strlen( $content ) > 40000 ) {
        return new WP_Error( 'invalid', 'Please check your name, email and comment.', [ 'status' => 400 ] );
    }
    if ( ! comments_open( $post ) ) {
        return new WP_Error( 'closed', 'Comments are closed for this article.', [ 'status' => 403 ] );
    }
    if ( get_option( 'comment_registration' ) && ! is_user_logged_in() ) {
        return new WP_Error( 'login_required', 'Please sign in to leave a comment.', [ 'status' => 401 ] );
    }
    // 使用数据库原子锁限制同一邮箱的并发提交，成功后保留一分钟。
    $lock = 'wokiee_blog_comment_' . md5( strtolower( $email ) );
    $previous = (int) get_option( $lock, 0 );
    if ( $previous && $previous < time() - MINUTE_IN_SECONDS ) {
        delete_option( $lock );
    }
    if ( ! add_option( $lock, time(), '', false ) ) {
        return new WP_Error( 'rate_limit', 'Please wait a minute before posting another comment.', [ 'status' => 429 ] );
    }
    $moderate = function ( $approved ) {
        return is_wp_error( $approved ) || in_array( $approved, [ 'spam', 'trash' ], true ) ? $approved : 0;
    };
    add_filter( 'pre_comment_approved', $moderate, PHP_INT_MAX, 2 );
    try {
        $comment = wp_handle_comment_submission( [
            'comment_post_ID' => $post->ID,
            'author' => $name, 'email' => $email, 'comment' => $content,
        ] );
        if ( is_wp_error( $comment ) ) {
            delete_option( $lock );
            return new WP_Error( $comment->get_error_code(), wp_strip_all_tags( $comment->get_error_message() ), [
                'status' => 'comment_duplicate' === $comment->get_error_code() ? 409 : 400,
            ] );
        }
    } finally {
        remove_filter( 'pre_comment_approved', $moderate, PHP_INT_MAX );
    }
    wp_schedule_single_event( time() + MINUTE_IN_SECONDS, 'wokiee_blog_release_comment_lock', [ $lock ] );
    return new WP_REST_Response( [ 'success' => true ], 201 );
}

add_action( 'wokiee_blog_release_comment_lock', function ( $key ) {
    if ( str_starts_with( $key, 'wokiee_blog_comment_' ) ) {
        delete_option( $key );
    }
} );
