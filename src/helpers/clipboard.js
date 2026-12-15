// Detect whether the async clipboard API is usable in the current context.
//
// navigator.clipboard only exists in a *secure context* (HTTPS or localhost).
// Captive portals serve over plain HTTP on a LAN IP, so on most browsers
// navigator.clipboard is undefined and the API calls throw a TypeError. This
// pure feature detection lets us hide the paste button and choose the copy path.
export function hasClipboardSupport() {
  return !!(
    typeof navigator !== "undefined" &&
    typeof window !== "undefined" &&
    window.isSecureContext !== false &&
    navigator.clipboard &&
    typeof navigator.clipboard.readText === "function"
  );
}

export function canUseAsyncClipboard() {
  return !!(
    typeof navigator !== "undefined" &&
    typeof window !== "undefined" &&
    window.isSecureContext !== false &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  );
}

// Legacy copy fallback for insecure HTTP origins where navigator.clipboard is
// unavailable. This MUST run synchronously inside the click handler so the
// browser still treats it as user-activated; callers must not await before it.
export function legacyCopyText(text) {
  if (typeof document === "undefined" || !document.body) {
    return false;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  textarea.style.fontSize = "16px"; // avoid mobile zoom when focused

  const activeElement = document.activeElement;
  const selection =
    typeof window !== "undefined" && typeof window.getSelection === "function"
      ? window.getSelection()
      : null;
  const previousRange =
    selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;

  let copied = false;
  document.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    if (/ipad|iphone|ipod/i.test(navigator.userAgent || "")) {
      // iOS Safari ignores select() on a readonly textarea unless a Range is
      // added before setSelectionRange.
      const range = document.createRange();
      range.selectNodeContents(textarea);
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
      textarea.setSelectionRange(0, text.length);
    } else {
      textarea.select();
      textarea.setSelectionRange(0, text.length);
    }
    copied = document.execCommand("copy");
  } catch (err) {
    console.error("failed to copy text with legacy fallback: ", err);
    copied = false;
  } finally {
    textarea.remove();
    if (activeElement && typeof activeElement.focus === "function") {
      try {
        activeElement.focus({ preventScroll: true });
      } catch {
        // restoring focus is best-effort
      }
    }
    if (selection) {
      selection.removeAllRanges();
      if (previousRange) {
        selection.addRange(previousRange);
      }
    }
  }
  return copied === true;
}

export async function copyToClipboard(text) {
  if (canUseAsyncClipboard()) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      console.warn("navigator.clipboard.writeText failed, using legacy fallback: ", err);
    }
  }
  return legacyCopyText(text);
}

// request text from the user's clipboard
export const requestPaste = async (i18n) => {
  try {
    // try to read text from the clipboard using the browser api
    const text = await navigator.clipboard.readText();
    if ("string" === typeof text) {
      // successfully read text, return it
      return {
        status: 1,
        value: text || "",
      };
    } else {
      // clipboard is empty or not a string, return error object
      return {
        status: 0,
        code: "CB002",
        label: i18n("CB002_label"),
        message: i18n("CB002_message"),
      };
    }
  } catch (err) {
    // handle permission denied or other errors
    if (err && err.name && err.name === "NotAllowedError") {
      // user denied clipboard access
      return {
        status: 0,
        code: "CB001",
        label: i18n("CB001_label"),
        message: i18n("CB001_message"),
      };
    } else {
      // other clipboard errors
      return {
        status: 0,
        code: "CB002",
        label: i18n("CB002_label"),
        message: i18n("CB002_message"),
      };
    }
  }
};

const buttonStates = new WeakMap();

// copy the given text to the user's clipboard and provide ui feedback
export const copyTextToClipboard = async (e, text, i18n) => {
  const target = e && (e.currentTarget || e.target);
  if (!target || typeof text !== "string" || text.length === 0) {
    return false;
  }

  const previousState = buttonStates.get(target);
  if (previousState && previousState.busy) {
    return false;
  }

  // Save the original label on the first click so a second click during the
  // "Copied!" feedback timer cannot capture the transient label as default.
  const defaultTextContent = previousState
    ? previousState.defaultTextContent
    : target.textContent;
  if (previousState && previousState.timer) {
    clearTimeout(previousState.timer);
  }

  const state = { busy: true, defaultTextContent, timer: null };
  buttonStates.set(target, state);

  // show copying state
  target.textContent = i18n("clipboard_copying");
  target.classList.remove("clipboard-success", "clipboard-error");
  target.classList.add("clipboard-copying");

  let copied = false;
  try {
    copied = await copyToClipboard(text);
  } catch (err) {
    console.error("failed to copy text: ", err);
    copied = false;
  }

  if (!copied) {
    console.error("failed to copy text: clipboard API unavailable in this browser");
  }

  target.classList.remove("clipboard-copying");
  target.classList.add(copied ? "clipboard-success" : "clipboard-error");
  target.textContent = i18n(copied ? "clipboard_success" : "clipboard_error");
  state.busy = false;
  state.timer = setTimeout(() => {
    target.classList.remove("clipboard-success", "clipboard-error");
    target.textContent = defaultTextContent;
    state.timer = null;
  }, 1000);

  return copied;
};
