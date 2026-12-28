package com.example.microui.hooks;

import com.codeborne.selenide.Selenide;
import com.codeborne.selenide.WebDriverRunner;
import io.cucumber.java.After;
import io.cucumber.java.AfterStep;
import io.cucumber.java.BeforeStep;
import io.cucumber.java.Scenario;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.json.Json;

import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * The service calls the page made, as the browser saw them: address, method, status and the JSON
 * answer. Lets a scenario check the screen against what the service returned right now, instead of
 * against fixed values:
 *
 * <pre>
 *   ServiceCalls.Call call = ServiceCalls.last("/api/accounts");   // waits for the call
 *   List&lt;Map&lt;String, Object&gt;&gt; accounts = call.json();            // then compare with the page
 * </pre>
 *
 * Recording is on when a test calls {@link #start()} or the run has -Dheal.calls=true (the kit's
 * tools/servis.mjs does that and also names a file outside the project, -Dheal.calls.file, where the
 * calls of every scenario are written). The answers hold real values: never print them, never write
 * them into the project folder.
 *
 * <p>A scenario can also make the page see a different answer, to reach a state the test data does not
 * have: {@link #change}, {@link #answerWith}, {@link #answerStatus}.
 */
public class ServiceCalls {

    /** One finished call. The body is null when the answer was not JSON. */
    public static final class Call {
        public final String url;
        public final String method;
        public final int status;
        public final long millis;
        public final String body;

        Call(Map<String, Object> raw) {
            url = String.valueOf(raw.get("url"));
            method = String.valueOf(raw.get("method"));
            status = ((Number) raw.get("status")).intValue();
            millis = ((Number) raw.get("ms")).longValue();
            body = raw.get("body") == null ? null : String.valueOf(raw.get("body"));
        }

        /** The answer as maps, lists, strings, numbers and booleans. */
        @SuppressWarnings("unchecked")
        public <T> T json() {
            return (T) new Json().toType(body, Object.class);
        }
    }

    // Wraps fetch and XMLHttpRequest of the page and keeps every finished call in window.__healCalls.
    private static final String HOOK_JS = """
        (function () {
          if (window.__healCalls) return;
          var calls = window.__healCalls = [];
          var LIMIT = 300, BODY = 300000;
          function keep(entry) { if (calls.length < LIMIT) calls.push(entry); return entry; }
          function isJson(type) { return String(type || '').toLowerCase().indexOf('json') >= 0; }
          // Rules set by ServiceCalls.change / answerWith / answerStatus: [{part, path, value, body, status}].
          function rulesFor(url) {
            var all = window.__healRules || [], hit = [];
            for (var i = 0; i < all.length; i++) if (String(url).indexOf(all[i].part) >= 0) hit.push(all[i]);
            return hit;
          }
          // path: "a.b", "list[0].field", "list[].field" (every element)
          function setPath(root, path, value) {
            var parts = path.split('.'), targets = [root];
            for (var i = 0; i < parts.length; i++) {
              var part = parts[i], bracket = part.indexOf('['), last = i === parts.length - 1, next = [];
              var name = bracket < 0 ? part : part.slice(0, bracket);
              var index = bracket < 0 ? null : part.slice(bracket + 1, part.length - 1);
              for (var t = 0; t < targets.length; t++) {
                var holder = targets[t];
                if (holder == null || typeof holder !== 'object') continue;
                if (index === null) {
                  if (last) holder[name] = value; else next.push(holder[name]);
                } else {
                  var list = name ? holder[name] : holder;
                  if (!Array.isArray(list)) continue;
                  var from = index === '' ? 0 : Number(index), to = index === '' ? list.length : from + 1;
                  for (var k = from; k < to && k < list.length; k++) {
                    if (last) list[k] = value; else next.push(list[k]);
                  }
                }
              }
              targets = next;
            }
          }
          function alter(rules, text) {
            var body = text, status = null;
            for (var i = 0; i < rules.length; i++) {
              var rule = rules[i];
              if (rule.body != null) body = rule.body;
              if (rule.status != null) status = rule.status;
              if (rule.path) {
                try { var parsed = JSON.parse(body); setPath(parsed, rule.path, rule.value); body = JSON.stringify(parsed); } catch (ignored) { }
              }
            }
            return { body: body, status: status };
          }
          var originalFetch = window.fetch;
          if (originalFetch) {
            window.fetch = function (input, init) {
              var started = Date.now();
              var url = typeof input === 'string' ? input : (input && input.url) || String(input);
              var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
              var rules = rulesFor(url);
              var answer = originalFetch.apply(this, arguments);
              if (rules.length) {
                answer = answer.then(function (response) {
                  return response.text().then(function (text) {
                    var changed = alter(rules, text);
                    var headers = new Headers(response.headers);
                    headers.delete('content-length');
                    headers.delete('content-encoding');
                    if (!headers.get('content-type')) headers.set('content-type', 'application/json');
                    return new Response(changed.body, { status: changed.status || response.status, statusText: response.statusText, headers: headers });
                  });
                }, function (error) {
                  // Only a whole answer (answerWith) can stand in for a call that did not get through.
                  var changed = alter(rules, '');
                  if (changed.body === '') throw error;
                  return new Response(changed.body, { status: changed.status || 200, headers: { 'content-type': 'application/json' } });
                });
              }
              return answer.then(function (response) {
                var entry = { url: url, method: method, status: response.status, ms: Date.now() - started, body: null, done: true };
                if (isJson(response.headers.get('content-type'))) {
                  entry.done = false;
                  response.clone().text().then(function (text) { entry.body = text.slice(0, BODY); entry.done = true; },
                    function () { entry.done = true; });
                }
                keep(entry);
                return response;
              }, function (error) {
                keep({ url: url, method: method, status: 0, ms: Date.now() - started, body: null, done: true });
                throw error;
              });
            };
          }
          var open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
          XMLHttpRequest.prototype.open = function (method, url) {
            this.__heal = { method: String(method).toUpperCase(), url: String(url) };
            return open.apply(this, arguments);
          };
          XMLHttpRequest.prototype.send = function () {
            var xhr = this, info = xhr.__heal, started = Date.now();
            var rules = info ? rulesFor(info.url) : [];
            if (rules.length) {
              // The page reads the answer through these three; the real request still goes out.
              var proto = XMLHttpRequest.prototype;
              var readText = Object.getOwnPropertyDescriptor(proto, 'responseText').get;
              var readResponse = Object.getOwnPropertyDescriptor(proto, 'response').get;
              var readStatus = Object.getOwnPropertyDescriptor(proto, 'status').get;
              var changed = null;
              var altered = function () {
                if (xhr.readyState !== 4) return null;
                if (!changed) {
                  var raw = '';
                  try { raw = xhr.responseType === 'json' ? JSON.stringify(readResponse.call(xhr)) : String(readText.call(xhr) || ''); } catch (ignored) { }
                  changed = alter(rules, raw);
                }
                return changed;
              };
              Object.defineProperty(xhr, 'responseText', { configurable: true, get: function () { var a = altered(); return a ? a.body : readText.call(xhr); } });
              Object.defineProperty(xhr, 'response', { configurable: true, get: function () {
                var a = altered();
                if (!a) return readResponse.call(xhr);
                if (xhr.responseType === 'json') { try { return JSON.parse(a.body); } catch (ignored) { return null; } }
                return xhr.responseType === '' || xhr.responseType === 'text' ? a.body : readResponse.call(xhr);
              } });
              Object.defineProperty(xhr, 'status', { configurable: true, get: function () { var a = altered(); return a && a.status ? a.status : readStatus.call(xhr); } });
            }
            if (info) {
              xhr.addEventListener('loadend', function () {
                var body = null;
                try {
                  if (xhr.responseType === 'json' && xhr.response != null) body = JSON.stringify(xhr.response).slice(0, BODY);
                  else if ((xhr.responseType === '' || xhr.responseType === 'text') && isJson(xhr.getResponseHeader('content-type'))) body = xhr.responseText.slice(0, BODY);
                } catch (ignored) { }
                keep({ url: info.url, method: info.method, status: xhr.status, ms: Date.now() - started, body: body, done: true });
              });
            }
            return send.apply(this, arguments);
          };
        })();
        """;

    // Takes the finished calls out of the page, so a later page load does not lose them.
    private static final String DRAIN_JS = """
        var calls = window.__healCalls || [];
        var finished = [];
        for (var i = calls.length - 1; i >= 0; i--) {
          if (calls[i].done) finished.unshift(calls.splice(i, 1)[0]);
        }
        return JSON.stringify(finished);
        """;

    private static final ThreadLocal<List<Call>> SEEN = ThreadLocal.withInitial(ArrayList::new);
    private static final ThreadLocal<WebDriver> HOOKED = new ThreadLocal<>();
    private static final ThreadLocal<Boolean> WANTED = ThreadLocal.withInitial(() -> Boolean.getBoolean("heal.calls"));

    /** Starts recording in the open browser: for the page that is open and for every page opened after it. */
    public static void start() {
        WANTED.set(true);
        if (!WebDriverRunner.hasWebDriverStarted()) {
            return; // the BeforeStep hook installs it once the browser is open
        }
        WebDriver driver = WebDriverRunner.getWebDriver();
        if (HOOKED.get() == driver) {
            return;
        }
        try {
            // Chromium browsers (Edge, Chrome): run the hook before any script of every new page.
            Method cdp = driver.getClass().getMethod("executeCdpCommand", String.class, Map.class);
            cdp.invoke(driver, "Page.addScriptToEvaluateOnNewDocument", Map.of("source", HOOK_JS));
        } catch (ReflectiveOperationException | RuntimeException notChromium) {
            // Other drivers: only pages already open are hooked; calls made while a new page loads are missed.
        }
        Selenide.executeJavaScript(HOOK_JS);
        HOOKED.set(driver);
    }

    // ---------- altered answers ----------

    private static final ThreadLocal<List<Map<String, Object>>> RULES = ThreadLocal.withInitial(ArrayList::new);
    private static final ThreadLocal<String> RULES_SCRIPT = new ThreadLocal<>();

    /**
     * From now on in this scenario, the page sees the answers of the calls whose address contains the
     * given text with one field set to the given value. The real call is still made; only what the page
     * reads changes. Field: "customer.segment", "accounts[0].blocked", "accounts[].type" (every element).
     * Call it before the page makes the call. This checks what the SCREEN does with such an answer; it
     * does not check that the service can return it.
     */
    public static void change(String addressPart, String field, Object value) {
        Map<String, Object> rule = new java.util.HashMap<>();
        rule.put("part", addressPart);
        rule.put("path", field);
        rule.put("value", value);
        addRule(rule);
    }

    /** The page sees this JSON text as the whole answer of such calls (also when the real call fails, with fetch). */
    public static void answerWith(String addressPart, String json) {
        addRule(Map.of("part", addressPart, "body", json));
    }

    /** The page sees this HTTP status for such calls, for example 500. */
    public static void answerStatus(String addressPart, int status) {
        addRule(Map.of("part", addressPart, "status", status));
    }

    private static void addRule(Map<String, Object> rule) {
        RULES.get().add(rule);
        start();
        pushRules();
    }

    private static void pushRules() {
        if (!WebDriverRunner.hasWebDriverStarted()) {
            return; // the BeforeStep hook pushes them once the browser is open
        }
        WebDriver driver = WebDriverRunner.getWebDriver();
        String script = "window.__healRules = " + new Json().toJson(RULES.get()).replace("\n", " ") + ";";
        try {
            Method cdp = driver.getClass().getMethod("executeCdpCommand", String.class, Map.class);
            if (RULES_SCRIPT.get() != null) {
                cdp.invoke(driver, "Page.removeScriptToEvaluateOnNewDocument", Map.of("identifier", RULES_SCRIPT.get()));
                RULES_SCRIPT.remove();
            }
            if (!RULES.get().isEmpty()) {
                Object added = cdp.invoke(driver, "Page.addScriptToEvaluateOnNewDocument", Map.of("source", script));
                if (added instanceof Map<?, ?> map && map.get("identifier") != null) {
                    RULES_SCRIPT.set(String.valueOf(map.get("identifier")));
                }
            }
        } catch (ReflectiveOperationException | RuntimeException notChromium) {
            // Other drivers: the rules reach only the page that is open now.
        }
        try {
            Selenide.executeJavaScript(script);
        } catch (RuntimeException pageGone) {
            // no page yet
        }
    }

    /** Every call seen in this scenario so far, oldest first. */
    public static List<Call> all() {
        drain();
        return new ArrayList<>(SEEN.get());
    }

    /**
     * The newest call whose address contains the given text. Waits up to ten seconds for it; fails
     * with a clear message when the page never made such a call.
     */
    public static Call last(String addressPart) {
        long deadline = System.currentTimeMillis() + 10_000;
        while (true) {
            List<Call> calls = all();
            for (int i = calls.size() - 1; i >= 0; i--) {
                if (calls.get(i).url.contains(addressPart)) {
                    return calls.get(i);
                }
            }
            if (System.currentTimeMillis() > deadline) {
                throw new AssertionError("HEAL-SERVIS cagri-yok: sayfa adresinde '" + addressPart + "' gecen bir servis cagrisi yapmadi"
                    + (HOOKED.get() == null ? " (kayit baslamamis: ServiceCalls.start() ya da -Dheal.calls=true)" : ""));
            }
            Selenide.sleep(200);
        }
    }

    @SuppressWarnings("unchecked")
    private static void drain() {
        if (HOOKED.get() == null || !WebDriverRunner.hasWebDriverStarted()) {
            return;
        }
        try {
            String finished = Selenide.executeJavaScript(DRAIN_JS);
            for (Map<String, Object> raw : (List<Map<String, Object>>) new Json().toType(finished, Object.class)) {
                SEEN.get().add(new Call(raw));
            }
        } catch (RuntimeException pageGone) {
            // between two pages there is nothing to read
        }
    }

    // ---------- page outline (only when the run asks for it with -Dheal.pages.file) ----------

    // What is on the page, shadow roots included: elements with a test id, controls and elements with own text.
    // arguments[0] is the test id attribute.
    private static final String PAGE_JS = """
        var attr = arguments[0], out = [], LIMIT = 1200;
        function ownText(node) {
          var s = '';
          for (var c = node.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) s += c.nodeValue;
          return s.replace(/[ \\t\\r\\n]+/g, ' ').trim().slice(0, 120);
        }
        function visible(el) {
          var r = el.getBoundingClientRect();
          if (!r.width && !r.height) return false;
          var st = getComputedStyle(el);
          return st.visibility !== 'hidden' && st.display !== 'none';
        }
        function visit(root, depth) {
          var kids = root.children || [];
          for (var i = 0; i < kids.length && out.length < LIMIT; i++) {
            var el = kids[i], tag = el.tagName.toLowerCase(), d = depth;
            if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'noscript' || tag === 'template') continue;
            var id = el.getAttribute(attr), own = ownText(el), role = el.getAttribute('role');
            var control = /^(input|select|textarea|button|a)$/.test(tag) || role;
            if ((id || own || control) && visible(el)) {
              var e = { d: depth, t: tag };
              if (id) e.id = id;
              if (own) e.x = own;
              if (role) e.r = role;
              if (tag === 'input') {
                e.ty = el.type;
                if (el.type === 'checkbox' || el.type === 'radio') e.c = el.checked;
                else if (el.type !== 'password' && el.value) e.v = String(el.value).slice(0, 120);
                if (el.placeholder) e.p = el.placeholder.slice(0, 60);
              } else if (tag === 'textarea' && el.value) {
                e.v = String(el.value).slice(0, 120);
              } else if (tag === 'select') {
                var option = el.options[el.selectedIndex];
                if (option) e.v = option.text.slice(0, 80);
                e.n = el.options.length;
              }
              if (el.disabled || el.getAttribute('aria-disabled') === 'true') e.off = true;
              var label = el.getAttribute('aria-label');
              if (label) e.l = label.slice(0, 80);
              out.push(e);
              d = depth + 1;
            }
            if (el.shadowRoot) visit(el.shadowRoot, d);
            visit(el, d);
          }
        }
        visit(document.body, 0);
        return JSON.stringify({ url: location.pathname + location.hash, title: document.title, elements: out, cut: out.length >= LIMIT });
        """;

    private static final ThreadLocal<Integer> STEP = ThreadLocal.withInitial(() -> 0);
    private static final ThreadLocal<Integer> LAST_PAGE = new ThreadLocal<>();

    /** Appends the outline of the page after a step, when it differs from the one before. */
    private static void capturePage(Scenario scenario) {
        String file = System.getProperty("heal.pages.file", "");
        int step = STEP.get() + 1;
        STEP.set(step);
        if (file.isBlank() || !WebDriverRunner.hasWebDriverStarted()) {
            return;
        }
        try {
            String page = Selenide.executeJavaScript(PAGE_JS, System.getProperty("heal.testid", "data-test-id"));
            if (page == null || Integer.valueOf(page.hashCode()).equals(LAST_PAGE.get())) {
                return;
            }
            LAST_PAGE.set(page.hashCode());
            Path out = Path.of(file);
            if (out.getParent() != null) {
                Files.createDirectories(out.getParent());
            }
            String line = "{\"scenario\":" + new Json().toJson(scenario.getName()) + ",\"step\":" + step + ",\"page\":" + page.replace("\n", " ") + "}\n";
            Files.writeString(out, line, StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException | RuntimeException pageGone) {
            // a page that cannot be read is skipped; the test itself is not affected
        }
    }

    /**
     * One line per finished scenario: name, tags, result. The kit's rule coverage report reads it.
     * No data of the application is written. -Dheal.results.file moves the file.
     */
    private static void writeResult(Scenario scenario) {
        try {
            Path out = Path.of(System.getProperty("heal.results.file", "target/heal/senaryo-sonuclari.jsonl"));
            if (out.getParent() != null) {
                Files.createDirectories(out.getParent());
            }
            Map<String, Object> line = new java.util.LinkedHashMap<>();
            line.put("name", scenario.getName());
            line.put("status", String.valueOf(scenario.getStatus()));
            line.put("tags", new ArrayList<>(scenario.getSourceTagNames()));
            line.put("uri", String.valueOf(scenario.getUri()));
            line.put("line", scenario.getLine());
            line.put("at", System.currentTimeMillis());
            line.put("altered", !RULES.get().isEmpty());
            Files.writeString(out, new Json().toJson(line).replace("\n", " ") + "\n", StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException | RuntimeException ignored) {
            // the report is a convenience; a test never fails because of it
        }
    }

    // ---------- hooks ----------

    @BeforeStep(order = 20000)
    public void installWhenBrowserIsOpen() {
        if (WANTED.get() && WebDriverRunner.hasWebDriverStarted() && HOOKED.get() != WebDriverRunner.getWebDriver()) {
            start();
            if (!RULES.get().isEmpty()) {
                pushRules();
            }
        }
    }

    @AfterStep(order = 20000)
    public void collectAfterStep(Scenario scenario) {
        drain();
        capturePage(scenario);
    }

    // Runs before hooks that close the browser. Writes the calls only where the run asked for it.
    @After(order = 20001)
    public void saveAndReset(Scenario scenario) {
        try {
            String file = System.getProperty("heal.calls.file", "");
            if (!file.isBlank() && HOOKED.get() != null) {
                Selenide.sleep(300); // let the last answers finish
                List<Call> calls = all();
                StringBuilder line = new StringBuilder("{\"scenario\":").append(new Json().toJson(scenario.getName())).append(",\"calls\":[");
                for (int i = 0; i < calls.size(); i++) {
                    Call call = calls.get(i);
                    line.append(i == 0 ? "" : ",").append(new Json().toJson(Map.of(
                        "url", call.url, "method", call.method, "status", call.status, "ms", call.millis,
                        "body", call.body == null ? "" : call.body)).replace("\n", " "));
                }
                Path out = Path.of(file);
                if (out.getParent() != null) {
                    Files.createDirectories(out.getParent());
                }
                Files.writeString(out, line.append("]}\n"), StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
            }
        } catch (IOException | RuntimeException error) {
            System.err.println("HEAL-SERVIS kayit yazilamadi: " + error.getClass().getSimpleName());
        } finally {
            writeResult(scenario);
            if (!RULES.get().isEmpty()) {
                RULES.get().clear();
                pushRules(); // the browser may serve the next scenario: it must not see these
            }
            RULES.remove();
            RULES_SCRIPT.remove();
            SEEN.remove();
            STEP.remove();
            LAST_PAGE.remove();
            HOOKED.remove();
            WANTED.remove();
        }
    }
}
