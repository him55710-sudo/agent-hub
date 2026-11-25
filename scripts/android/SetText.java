package app.agenthub.input;

import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.view.KeyEvent;
import android.os.Handler;
import android.os.Looper;
import android.graphics.Rect;
import com.android.uiautomator.core.UiObject;
import com.android.uiautomator.core.UiSelector;
import com.android.uiautomator.testrunner.UiAutomatorTestCase;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

/** One-shot text input under the user's existing ADB authorization. No installed app or service. */
public final class SetText extends UiAutomatorTestCase {
    private void tapLabel(String pkg, String... labels) throws Exception {
        for (int attempt = 0; attempt < 20; attempt++) {
            for (String label : labels) {
                UiSelector[] selectors = {new UiSelector().packageName(pkg).description(label), new UiSelector().packageName(pkg).text(label)};
                for (UiSelector selector : selectors) {
                    UiObject target = new UiObject(selector);
                    if (target.exists() && !new UiObject(selector.instance(1)).exists()) {
                        Rect bounds = target.getBounds();
                        assertEquals("Text menu action failed", 0, new ProcessBuilder("input", "tap", Integer.toString(bounds.centerX()), Integer.toString(bounds.centerY())).start().waitFor());
                        return;
                    }
                }
            }
            SystemClock.sleep(100);
        }
        fail("The text editing menu is unavailable");
    }
    private static final class Field extends UiObject {
        Field(UiSelector selector) { super(selector); }
        AccessibilityNodeInfo node() { return findAccessibilityNodeInfo(2000); }
    }
    public void testSetText() throws Exception {
        String path = getParams().getString("request");
        assertTrue("Unexpected request file", path != null && path.matches("/data/local/tmp/agenthub-input-[a-f0-9-]+\\.json"));
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (FileInputStream input = new FileInputStream(path)) {
            byte[] buffer = new byte[4096]; int count;
            while ((count = input.read(buffer)) != -1) {
                bytes.write(buffer, 0, count);
                assertTrue("Request too large", bytes.size() <= 200000);
            }
        }
        JSONObject request = new JSONObject(new String(bytes.toByteArray(), "UTF-8"));
        String pkg = request.getString("package");
        assertTrue("Unsupported app", pkg.equals("ai.manus.agents") || pkg.equals("com.pickle.client") || pkg.equals("com.vooy.mobile"));
        JSONArray markers = request.getJSONArray("markers");
        assertTrue("Chat context is required", markers.length() >= 2 && markers.length() <= 8);
        for (int i = 0; i < markers.length(); i++) {
            String marker = markers.getString(i);
            assertTrue("Chat context changed", new UiObject(new UiSelector().packageName(pkg).text(marker)).exists()
                || new UiObject(new UiSelector().packageName(pkg).description(marker)).exists());
        }
        UiSelector selector = new UiSelector().packageName(pkg).className("android.widget.EditText");
        String resource = request.optString("resource"), description = request.optString("description");
        if (!resource.isEmpty()) selector = selector.resourceId(resource);
        else if (!description.isEmpty()) selector = selector.description(description);
        assertFalse("More than one matching input", new UiObject(selector.instance(1)).exists());
        Field field = new Field(selector.instance(0));
        AccessibilityNodeInfo node = field.node();
        assertNotNull("Chat input is absent", node);
        assertTrue("Unsafe input", node.isEditable() && node.isEnabled() && node.isVisibleToUser() && !node.isPassword() && pkg.contentEquals(node.getPackageName()));
        String expected = request.getString("expected"), text = request.getString("text");
        assertTrue("The existing draft changed", expected.equals(node.getText() == null ? "" : node.getText().toString()));
        if (request.has("maxChars")) assertTrue("Input limit exceeded", text.length() <= request.getInt("maxChars"));
        if (!pkg.equals("ai.manus.agents")) {
            Bundle arguments = new Bundle();
            arguments.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
            assertTrue("The native input did not accept text", node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments));
            boolean matched = false;
            for (int attempt = 0; attempt < 30; attempt++) {
                SystemClock.sleep(100); AccessibilityNodeInfo after = field.node();
                if (after != null && after.refresh() && text.equals(after.getText() == null ? "" : after.getText().toString())) { matched = true; break; }
            }
            assertTrue("The native input text did not match", matched);
            System.out.println("AGENT_HUB_INPUT_OK " + text.length());
            return;
        }
        // Flutter may update its accessibility cache without updating its text controller.
        // Paste through the actual input connection so the app receives its normal edit event.
        Class<?> activityThread = Class.forName("android.app.ActivityThread");
        Object thread = activityThread.getMethod("systemMain").invoke(null);
        Context system = (Context) activityThread.getMethod("getSystemContext").invoke(thread);
        Context shell = system.createPackageContext("com.android.shell", 0);
        Context shellIdentity = new ContextWrapper(shell) {
            public String getOpPackageName() { return "com.android.shell"; }
        };
        ClipboardManager clipboard = ClipboardManager.class.getDeclaredConstructor(Context.class, Handler.class)
            .newInstance(shellIdentity, new Handler(Looper.getMainLooper()));
        String label = "Agent Hub " + System.currentTimeMillis();
        clipboard.setPrimaryClip(ClipData.newPlainText(label, text));
        try {
        assertTrue("The clipboard did not retain the owned text", clipboard.getPrimaryClipDescription() != null && label.contentEquals(clipboard.getPrimaryClipDescription().getLabel()) && clipboard.getPrimaryClip() != null && text.contentEquals(clipboard.getPrimaryClip().getItemAt(0).getText()));
        Rect bounds = new Rect(); node.getBoundsInScreen(bounds);
        assertEquals("Input focus failed", 0, new ProcessBuilder("input", "tap", Integer.toString(bounds.centerX()), Integer.toString(bounds.centerY())).start().waitFor());
        boolean focused = false;
        for (int attempt = 0; attempt < 20; attempt++) {
            SystemClock.sleep(100); AccessibilityNodeInfo current = field.node();
            if (current != null && current.refresh() && current.isFocused()) { focused = true; break; }
        }
        assertTrue("The input did not receive focus", focused);
        assertEquals("Opening the text menu failed", 0, new ProcessBuilder("input", "swipe", Integer.toString(bounds.centerX()), Integer.toString(bounds.centerY()), Integer.toString(bounds.centerX()), Integer.toString(bounds.centerY()), "900").start().waitFor());
        if (!expected.isEmpty()) tapLabel(pkg, "전체 선택", "Select all");
        tapLabel(pkg, "붙여넣기", "Paste");
        boolean matched = false;
        for (int attempt = 0; attempt < 30; attempt++) {
            SystemClock.sleep(100);
            AccessibilityNodeInfo after = field.node();
            if (after != null) {
                after.refresh();
                if (text.equals(after.getText() == null ? "" : after.getText().toString())) { matched = true; break; }
            }
        }
        assertTrue("The inserted text did not match", matched);
        AccessibilityNodeInfo finalNode = field.node();
        assertNotNull("Input disappeared", finalNode);
        Rect finalBounds = new Rect(); finalNode.getBoundsInScreen(finalBounds);
        assertEquals("Dismissing the editing toolbar failed", 0, new ProcessBuilder("input", "tap", Integer.toString(finalBounds.centerX()), Integer.toString(finalBounds.centerY())).start().waitFor());
        System.out.println("AGENT_HUB_INPUT_OK " + text.length());
        } finally {
            try {
                if (clipboard.getPrimaryClipDescription() != null && label.contentEquals(clipboard.getPrimaryClipDescription().getLabel())) clipboard.setPrimaryClip(ClipData.newPlainText("", ""));
            } catch (RuntimeException ignored) { /* Never read or replace a different clipboard item. */ }
        }
    }
}
