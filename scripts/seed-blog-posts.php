<?php
// 为博客验收创建英文演示文章，复用媒体库，重复运行保留后台修改。
$path = getenv( 'WORDPRESS_PATH' );
if ( ! $path || ! is_file( $path . '/wp-load.php' ) ) {
    throw new RuntimeException( '请通过 WORDPRESS_PATH 指定 WordPress 安装目录。' );
}
require $path . '/wp-load.php';
$lock = fopen( sys_get_temp_dir() . '/wokiee-blog-seed-' . md5( ABSPATH ) . '.lock', 'c' );
if ( ! $lock || ! flock( $lock, LOCK_EX | LOCK_NB ) ) {
    throw new RuntimeException( '博客演示内容正在导入，请稍后重试。' );
}
$entries = [
    [
        'slug' => 'sample-everyday-cotton', 'title' => 'Five Ways to Wear Your Everyday Cotton Tee',
        'category' => 'Style', 'product' => 'sample-cotton-tee',
        'excerpt' => 'A cotton tee can anchor a week of outfits. Try these five combinations with pieces you already reach for.',
        'sections' => [
            [ 'Start with straight-leg denim', 'Tuck the front of your tee into straight-leg jeans and add sneakers. Keep the hem loose at the sides so the outfit stays comfortable when you sit down.' ],
            [ 'Add a lightweight jacket', 'A jacket gives a plain tee a different outline. Choose a length that finishes near the waistband, then leave it open so the layers remain visible.' ],
            [ 'Pair it with tailored trousers', 'A plain tee works with pleated trousers and loafers. Check the sleeve length and shoulder seam before adding accessories. A neat fit keeps the combination balanced.' ],
            [ 'Wear it under a shirt', 'An unbuttoned shirt adds a second colour and an extra layer for cooler evenings. Let the tee sit close to the body so the outer shirt can move freely.' ],
            [ 'Keep the accessories simple', 'Finish with a watch or a compact shoulder bag. Try the outfit with one accessory first, then add another only when it serves a purpose.' ],
        ],
    ],
    [
        'slug' => 'sample-denim-fit-guide', 'title' => 'A Practical Guide to Finding Your Denim Fit',
        'category' => 'Guides', 'product' => 'sample-denim-jeans',
        'excerpt' => 'Waist, rise and leg shape all change how a pair of jeans feels. Use a pair you already like as the starting point.',
        'sections' => [
            [ 'Measure a pair that fits', 'Lay your favourite jeans flat without stretching the fabric. Measure across the waistband, then compare the result with the product size guide. Check whether the guide lists garment or body measurements.' ],
            [ 'Look at the rise', 'The rise determines where the waistband sits. Measure from the crotch seam to the top of the waistband on your existing pair to give yourself a point of comparison.' ],
            [ 'Compare the leg shape', 'A straight leg keeps a similar width below the knee. A tapered leg narrows toward the ankle. Try both with the shoes you plan to wear most often.' ],
            [ 'Check the seated fit', 'Sit down, bend your knees and walk a few steps. The waistband should stay comfortable through those movements. Review the fabric composition for any stretch content.' ],
        ],
    ],
    [
        'slug' => 'sample-sneaker-care', 'title' => 'How to Care for Your Everyday Sneakers',
        'category' => 'Care', 'product' => 'sample-red-sneakers',
        'excerpt' => 'A small cleaning routine can keep everyday shoes ready for the next outing. Start by checking the care instructions for the upper material.',
        'sections' => [
            [ 'Remove loose dirt first', 'Let surface mud dry before using a soft brush. Work gently around seams and stitched panels. Remove the laces so you can reach the tongue and eyelets.' ],
            [ 'Test before cleaning', 'Try a small amount of cleaner on a hidden area. Use a product intended for the material of your shoes and follow its instructions. Different uppers need different care.' ],
            [ 'Let the shoes air dry', 'Blot away excess moisture and leave the shoes in a ventilated space. Keep them away from direct heat. Stuffing them with clean paper can help them hold their shape.' ],
            [ 'Rotate and store', 'Give shoes time to dry between wears. Store them on a shelf where air can circulate, and brush off surface dust before putting them away.' ],
        ],
    ],
    [
        'slug' => 'sample-accessory-edit', 'title' => 'Choosing Accessories for a Smaller Wardrobe',
        'category' => 'Style', 'product' => 'sample-shoulder-bag',
        'excerpt' => 'Start with the things you carry and the colours you wear. A few useful accessories can work across several outfits.',
        'sections' => [
            [ 'List your everyday essentials', 'Choose a bag around what you actually carry. Check the dimensions against your phone, keys and wallet before deciding on a shape.' ],
            [ 'Repeat a colour', 'Pick one colour from your clothing and repeat it in an accessory. Black, white and a favourite accent colour can each work depending on the rest of your wardrobe.' ],
            [ 'Consider the hardware', 'Look at the metal finishes on your watch, belt and bag. Repeating a finish gives the outfit a connection while leaving room to vary texture and shape.' ],
            [ 'Try it with three outfits', 'Before adding something new, pair it with three outfits you already wear. This makes it easier to see whether the piece will have a place in your routine.' ],
        ],
    ],
    [
        'slug' => 'sample-jacket-layers', 'title' => 'Layering a Jacket Through Changing Weather',
        'category' => 'Guides', 'product' => 'sample-leather-jacket',
        'excerpt' => 'Build layers you can take off and carry. Check sleeve room, hem lengths and the forecast before heading out.',
        'sections' => [
            [ 'Begin with a light base', 'A tee or thin shirt gives you a comfortable starting point. Avoid bunching at the sleeves by checking the fit before adding another layer.' ],
            [ 'Leave room at the shoulders', 'Raise your arms and reach forward with the jacket on. If the shoulders pull, try a thinner middle layer or compare another jacket size with the measurements.' ],
            [ 'Vary the lengths', 'Try the jacket open and closed. Check where each hem ends, especially when combining a long shirt with a shorter outer layer.' ],
            [ 'Plan for the warmer part of the day', 'Make sure your base layer works on its own. Choose a bag with enough room for a light layer if the weather is likely to change.' ],
        ],
    ],
    [
        'slug' => 'sample-watch-details', 'title' => 'The Details to Check When Choosing a Watch',
        'category' => 'Guides', 'product' => 'sample-minimal-watch',
        'excerpt' => 'Case size, strap fit and dial readability matter during everyday use. Compare these details before choosing your next watch.',
        'sections' => [
            [ 'Compare the case dimensions', 'Measure a watch you already find comfortable. Check both the case diameter and thickness against the product specifications.' ],
            [ 'Think about the strap', 'A strap should be comfortable when your wrist moves. Read the adjustment information and check whether the strap can be replaced.' ],
            [ 'Look at the dial', 'Choose a dial you can read at a glance. Contrast between the hands and face can matter more than extra markings.' ],
            [ 'Read the care information', 'Check the product guidance before exposing a watch to water or cleaning products. Store it separately from other metal accessories to reduce surface scratches.' ],
        ],
    ],
];
$author = get_users( [ 'role' => 'administrator', 'number' => 1, 'fields' => 'ID' ] )[0] ?? 0;
foreach ( $entries as $index => $entry ) {
    $existing = get_posts( [ 'post_type' => 'post', 'post_status' => 'any', 'name' => $entry['slug'], 'posts_per_page' => 1 ] );
    if ( $existing ) {
        if ( in_array( '--repair-images', $argv, true ) && get_post_meta( $existing[0]->ID, '_wokiee_sample_blog', true ) && ! get_post_thumbnail_id( $existing[0] ) ) {
            $product = get_page_by_path( $entry['product'], OBJECT, 'product' );
            $image = $product ? get_post_thumbnail_id( $product ) : 0;
            if ( $image ) {
                set_post_thumbnail( $existing[0]->ID, $image );
            }
        }
        echo "保留文章 " . $existing[0]->ID . ' ' . $entry['slug'] . PHP_EOL;
        continue;
    }
    $term = term_exists( $entry['category'], 'category' );
    if ( ! $term ) {
        $term = wp_insert_term( $entry['category'], 'category' );
    }
    if ( is_wp_error( $term ) ) {
        throw new RuntimeException( $term->get_error_message() );
    }
    $product = get_page_by_path( $entry['product'], OBJECT, 'product' );
    $image_id = $product ? get_post_thumbnail_id( $product ) : 0;
    if ( ! $image_id ) {
        // 使用媒体库的演示商品图片，避免导入外部图片。
        $media = get_posts( [ 'post_type' => 'attachment', 'post_status' => 'inherit', 'posts_per_page' => 1, 's' => 'wokiee-sample' ] );
        $image_id = $media ? $media[0]->ID : 0;
    }
    $content = '<p>' . esc_html( $entry['excerpt'] ) . '</p>';
    foreach ( $entry['sections'] as $section_index => $section ) {
        $content .= '<h2>' . ( $section_index + 1 ) . '. ' . esc_html( $section[0] ) . '</h2><p>' . esc_html( $section[1] ) . '</p>';
        if ( 1 === $section_index && $image_id ) {
            $content .= '<figure class="wp-block-image">' . wp_get_attachment_image( $image_id, 'large' ) . '</figure>';
        }
    }
    $content .= '<blockquote><p><strong>Before you choose</strong></p><p>Compare the product measurements and care information with what you need. The right choice should fit the way you use it.</p></blockquote>';
    $id = wp_insert_post( [
        'post_type' => 'post', 'post_status' => 'publish', 'post_author' => $author,
        'post_name' => $entry['slug'], 'post_title' => $entry['title'],
        'post_excerpt' => $entry['excerpt'], 'post_content' => $content,
        'post_date' => date( 'Y-m-d H:i:s', current_time( 'timestamp' ) - $index * DAY_IN_SECONDS ),
        'post_category' => [ (int) $term['term_id'] ],
        'comment_status' => 'open', 'meta_input' => [ '_wokiee_sample_blog' => 1 ],
    ], true );
    if ( is_wp_error( $id ) ) {
        throw new RuntimeException( $id->get_error_message() );
    }
    if ( $image_id ) {
        set_post_thumbnail( $id, $image_id );
    }
    wp_set_post_tags( $id, [ 'Wardrobe', 'Everyday style' ] );
    echo "创建文章 " . $id . ' ' . $entry['slug'] . PHP_EOL;
}
