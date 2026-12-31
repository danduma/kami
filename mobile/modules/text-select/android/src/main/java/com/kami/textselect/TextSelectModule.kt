package com.kami.textselect

import android.os.SystemClock
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.TextView
import com.facebook.react.ReactRootView
import com.facebook.react.uimanager.TouchTargetHelper
import com.facebook.react.views.scroll.ReactScrollView
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference
import kotlin.math.max

/**
 * The text of a message is not selectable, because holding a message opens its menu. This makes the
 * text that was held selectable for as long as something in it is selected.
 */
class TextSelectModule : Module() {
  private var held: Held? = null
  private var selection: Selection? = null

  override fun definition() = ModuleDefinition {
    Name("KamiTextSelect")

    AsyncFunction("mark") { x: Float, y: Float ->
      held = appContext.currentActivity?.window?.decorView?.let { find(it, x, y) }
      val text = held?.text?.get()
      if (text == null) "none" else if (text === selection?.text) "active" else "text"
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("select") { promise: Promise ->
      val from = held
      val text = from?.text?.get()
      held = null
      selection?.finish()
      if (from == null || text == null) promise.resolve(null)
      else Selection(text, from.x, from.y) { ended -> if (selection === ended) selection = null; promise.resolve(null) }.also { selection = it }.begin()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("end") { selection?.finish(); Unit }.runOnQueue(Queues.MAIN)
  }

  private fun find(window: View, x: Float, y: Float): Held? {
    val root = reactRoot(window) ?: return null
    val density = root.resources.displayMetrics.density
    val target = TouchTargetHelper.findTargetPathAndCoordinatesForTouch(x * density, y * density, root, FloatArray(2))
    // The text under the finger, or else the nearest one in the smallest part of the message that has any.
    for (view in target.mapNotNull { it.getView() }) {
      if (view is ReactScrollView) return null
      val near = texts(view).map { at(it, root, x * density, y * density) }.minByOrNull { it.distance }
      if (near != null) return near
    }
    return null
  }

  private fun reactRoot(view: View): ReactRootView? {
    if (view is ReactRootView) return view
    if (view is ViewGroup) for (index in 0 until view.childCount) reactRoot(view.getChildAt(index))?.let { return it }
    return null
  }

  private fun texts(view: View): List<TextView> = when {
    view.visibility != View.VISIBLE -> emptyList()
    view is TextView -> if (view is EditText || view.text.isBlank()) emptyList() else listOf(view)
    view is ViewGroup -> (0 until view.childCount).flatMap { texts(view.getChildAt(it)) }
    else -> emptyList()
  }

  private fun at(text: TextView, root: View, x: Float, y: Float): Held {
    val own = IntArray(2).also(text::getLocationInWindow)
    val base = IntArray(2).also(root::getLocationInWindow)
    val inX = x + base[0] - own[0]
    val inY = y + base[1] - own[1]
    val aside = max(0f, max(-inX, inX - text.width))
    val above = max(0f, max(-inY, inY - text.height))
    return Held(WeakReference(text), inX.coerceIn(1f, max(1f, text.width - 1f)), inY.coerceIn(1f, max(1f, text.height - 1f)), aside * aside + above * above)
  }
}

private class Held(val text: WeakReference<TextView>, val x: Float, val y: Float, val distance: Float)

/** One selection, from the held place until it is copied, given up or gone. */
private class Selection(val text: TextView, private val x: Float, private val y: Float, private val ended: (Selection) -> Unit) :
  ActionMode.Callback, View.OnAttachStateChangeListener {
  private var over = false
  private var begun = false
  private var bar = false
  private val lists = generateSequence(text.parent) { it.parent }.filterIsInstance<ReactScrollView>().toList()
  private val focus = text.onFocusChangeListener

  fun begin() {
    text.addOnAttachStateChangeListener(this)
    startWhenFocused(SystemClock.uptimeMillis() + PATIENCE)
  }

  /** The menu was a window of its own. Nothing can be selected before this one has the focus again. */
  private fun startWhenFocused(until: Long) {
    if (over) return
    if (text.hasWindowFocus()) start()
    else if (SystemClock.uptimeMillis() > until) finish()
    else text.postDelayed({ startWhenFocused(until) }, 16)
  }

  private fun start() {
    // Otherwise the chat jumps to the beginning of the text that gets the focus.
    lists.forEach { it.setScrollsChildToFocus(false) }
    text.setTextIsSelectable(true)
    text.customSelectionActionModeCallback = this
    // It has no lines now until it is laid out, and React Native does that only when the words change.
    text.measure(View.MeasureSpec.makeMeasureSpec(text.width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(text.height, View.MeasureSpec.EXACTLY))
    text.layout(text.left, text.top, text.right, text.bottom)
    text.requestFocus()
    text.setOnFocusChangeListener { view, has -> focus?.onFocusChange(view, has); if (!has && view.hasWindowFocus()) finish() }
    // Android selects the word where it was touched last.
    val now = SystemClock.uptimeMillis()
    touch(now, MotionEvent.ACTION_DOWN)
    text.performLongClick()
    touch(now, MotionEvent.ACTION_UP)
    begun = true
    if (!text.hasSelection()) finish()
  }

  private fun touch(from: Long, action: Int) {
    val event = MotionEvent.obtain(from, SystemClock.uptimeMillis(), action, x, y, 0)
    text.dispatchTouchEvent(event)
    event.recycle()
  }

  fun finish() {
    if (over) return
    over = true
    text.removeOnAttachStateChangeListener(this)
    if (text.customSelectionActionModeCallback === this) {
      text.onFocusChangeListener = focus
      text.customSelectionActionModeCallback = null
      text.clearFocus()
      text.setTextIsSelectable(false)
      if (text.isAttachedToWindow) {
        text.measure(View.MeasureSpec.makeMeasureSpec(text.width, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(text.height, View.MeasureSpec.EXACTLY))
        text.layout(text.left, text.top, text.right, text.bottom)
      }
      text.invalidate()
      lists.forEach { it.setScrollsChildToFocus(true) }
    }
    ended(this)
  }

  override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean { bar = true; return true }
  override fun onPrepareActionMode(mode: ActionMode, menu: Menu) = false
  override fun onActionItemClicked(mode: ActionMode, item: MenuItem) = false
  override fun onDestroyActionMode(mode: ActionMode) {
    bar = false
    // It also goes for a moment while everything is selected, or while another app is in front.
    text.postDelayed({ if (begun && !bar && !text.hasSelection()) finish() }, 200)
  }
  override fun onViewAttachedToWindow(view: View) {}
  override fun onViewDetachedFromWindow(view: View) = finish()

  private companion object { const val PATIENCE = 1500L }
}
