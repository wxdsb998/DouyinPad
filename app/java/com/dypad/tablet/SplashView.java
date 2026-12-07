package com.dypad.tablet;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffColorFilter;
import android.graphics.RectF;
import android.view.View;

/**
 * 启动页图标：抖音品牌「双影故障」动效。
 * 青 (#25F4EE)、红 (#FE2C55) 两个色偏副本在底层按正弦规律抖动错位，
 * 原图标盖在上面，只在边缘露出彩色描边；整体带轻微呼吸缩放。
 */
public class SplashView extends View {

    private static final int CYAN = Color.parseColor("#25F4EE");
    private static final int RED = Color.parseColor("#FE2C55");

    private final Bitmap icon;
    private final Paint paintCyan = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint paintRed = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint paintBase = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Path clipPath = new Path();
    private final RectF rect = new RectF();

    private final ValueAnimator animator;
    private float phase;

    public SplashView(Context context) {
        super(context);
        icon = BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
        paintCyan.setColorFilter(new PorterDuffColorFilter(CYAN, PorterDuff.Mode.SRC_IN));
        paintRed.setColorFilter(new PorterDuffColorFilter(RED, PorterDuff.Mode.SRC_IN));

        animator = ValueAnimator.ofFloat(0f, (float) (Math.PI * 2));
        animator.setDuration(1700L);
        animator.setRepeatCount(ValueAnimator.INFINITE);
        animator.setInterpolator(null);
        animator.addUpdateListener(animation -> {
            phase = (Float) animation.getAnimatedValue();
            invalidate();
        });
        animator.start();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (icon == null || icon.isRecycled()) return;
        float w = getWidth();
        float h = getHeight();
        if (w <= 0 || h <= 0) return;
        float side = Math.min(w, h) * 0.80f;
        float cx = w / 2f;
        float cy = h / 2f;
        rect.set(cx - side / 2f, cy - side / 2f, cx + side / 2f, cy + side / 2f);
        float radius = side * 0.24f;

        clipPath.reset();
        clipPath.addRoundRect(rect, radius, radius, Path.Direction.CW);

        float dx = (float) Math.sin(phase) * side * 0.05f;
        float dy = (float) Math.cos(phase * 0.7f) * side * 0.022f;
        float breathe = 1f + 0.032f * (float) Math.sin(phase * 0.9f);

        canvas.save();
        canvas.clipPath(clipPath);

        canvas.save();
        canvas.translate(dx, dy);
        canvas.scale(breathe, breathe, cx, cy);
        canvas.drawBitmap(icon, null, rect, paintCyan);
        canvas.restore();

        canvas.save();
        canvas.translate(-dx, -dy);
        canvas.scale(breathe, breathe, cx, cy);
        canvas.drawBitmap(icon, null, rect, paintRed);
        canvas.restore();

        canvas.scale(breathe, breathe, cx, cy);
        canvas.drawBitmap(icon, null, rect, paintBase);
        canvas.restore();
    }

    @Override
    protected void onDetachedFromWindow() {
        if (animator != null) {
            animator.cancel();
        }
        super.onDetachedFromWindow();
    }

    /** 启动页移除后调用：停产动画并释放位图，避免常驻 UI 线程与内存 */
    public void release() {
        if (animator != null) {
            animator.cancel();
        }
        if (icon != null && !icon.isRecycled()) {
            icon.recycle();
        }
    }
}
