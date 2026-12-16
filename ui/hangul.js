// Korean input in WebKit (Safari, WKWebView): the macOS Korean IME fires no composition events.
// It inserts a new syllable as an `insertText` input and rewrites it in place with
// `insertReplacementText`; xterm.js forwards only the first, so 안 arrives as ㅇ (xterm.js #6284).
// Like herdr's marked text, the syllable still being typed is held and shown at the cursor, and
// the program gets only finished syllables. Pure state: the caller feeds events and acts on 'take'.
(function (root) {
  'use strict';
  var HANGUL = /[\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7a3\ud7b0-\ud7ff]/;
  // Shift, Ctrl, Alt, CapsLock, Meta: pressing one does not end the syllable (Shift makes ㅆ in 했).
  var MODIFIER = { 16: 1, 17: 1, 18: 1, 20: 1, 91: 1, 92: 1, 93: 1, 224: 1 };

  function create(send, show) {
    var held = null;
    function set(v) { held = v; show(held); }
    function flush() { if (held) { var h = held; set(null); send(h); } }
    return {
      held: function () { return held; },
      flush: flush,
      // ev: {inputType, data, isComposing}. 'take' means stop the event before xterm sees it.
      input: function (ev) {
        if (ev.isComposing) return 'pass';
        if (ev.inputType === 'insertText' && ev.data && HANGUL.test(ev.data)) { flush(); set(ev.data); return 'take'; }
        if (ev.inputType === 'insertReplacementText' && held != null) { set(ev.data || null); return 'take'; }
        if (ev.inputType === 'deleteContentBackward' && held != null) { set(null); return 'take'; }
        flush();
        return 'pass';
      },
      // ev: {keyCode}. While a syllable is held the IME's own keys (229) stay away from xterm, whose
      // textarea diff for them can resend text (xterm.js #6045); any other key sends the syllable first.
      keydown: function (ev) {
        if (held == null) return 'pass';
        if (ev.keyCode === 229) return 'take';
        if (!MODIFIER[ev.keyCode]) flush();
        return 'pass';
      },
      blur: flush
    };
  }
  root.kitHangul = { create: create, HANGUL: HANGUL };
})(typeof window !== 'undefined' ? window : globalThis);
