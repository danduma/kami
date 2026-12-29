package com.kami.sideswipe

import android.content.Context
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.HorizontalScrollView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs

class SideSwipeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KamiSideSwipe")
    View(SideSwipeView::class) {
      Prop("on") { view: SideSwipeView, value: Boolean -> view.on = value }
    }
  }
}

/**
 * A list takes a finger as soon as it has moved a little up or down, however far it went sideways, and
 * JavaScript then hears no more of it. This looks at each movement first. If the finger goes mostly
 * sideways, the lists under it leave it alone, and the swipes written in JavaScript get it.
 */
class SideSwipeView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var on = false
  private val slop = ViewConfiguration.get(context).scaledTouchSlop
  private var x = 0f
  private var y = 0f
  private var decided = true

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> { x = event.x; y = event.y; decided = !on }
      MotionEvent.ACTION_POINTER_DOWN -> decided = true
      MotionEvent.ACTION_MOVE -> if (!decided) {
        val across = abs(event.x - x)
        val along = abs(event.y - y)
        // The same distance at which a list would take the finger.
        if (maxOf(across, along) > slop) {
          decided = true
          if (across > along * LEAN) holdLists(this, x, y)
        }
      }
    }
    return super.dispatchTouchEvent(event)
  }

  private fun holdLists(parent: ViewGroup, x: Float, y: Float) {
    for (at in 0 until parent.childCount) {
      val child = parent.getChildAt(at) as? ViewGroup ?: continue
      val inX = x + parent.scrollX - child.left - child.translationX
      val inY = y + parent.scrollY - child.top - child.translationY
      if (child.visibility != VISIBLE || inX < 0 || inY < 0 || inX >= child.width || inY >= child.height) continue
      if (child !is HorizontalScrollView && (child.canScrollVertically(1) || child.canScrollVertically(-1))) child.requestDisallowInterceptTouchEvent(true)
      holdLists(child, inX, inY)
    }
  }

  private companion object {
    /** `lean` in workspaceDrawerGesture.ts is the same. */
    const val LEAN = .8f
  }
}
