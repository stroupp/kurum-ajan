package com.example.microui.hooks;

import com.codeborne.selenide.Selenide;
import com.codeborne.selenide.WebDriverRunner;
import io.cucumber.java.After;
import io.cucumber.java.Scenario;
import org.openqa.selenium.OutputType;
import org.openqa.selenium.TakesScreenshot;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * On a failed scenario, saves what a healer needs:
 *   target/heal/failed-page.html        full DOM including open shadow roots
 *   target/heal/failed-candidates.json  compact list of every element that has a test id
 *   target/heal/failed-screen.png       what the screen looked like
 * With -Dheal.snapshot=always it also saves the candidate list and the simplified page tree of every
 * scenario, passed or failed, under target/heal/snapshots/ and target/heal/trees/.
 */
public class FailureHooks {
    private static final Path DIR = Path.of("target", "heal");

    private static final String SNAPSHOT_JS = """
        const TEST_ID = arguments[0];
        const candidates = [];

        function escapeAttribute(value) {
          return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        }

        function shortText(element) {
          return (element.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
        }

        function labelOf(element) {
          const label = element.closest('label');
          if (label) {
            const own = Array.from(label.childNodes)
              .filter(node => node.nodeType === Node.TEXT_NODE)
              .map(node => node.textContent.trim())
              .join(' ')
              .trim();
            if (own) return own;
          }
          return element.getAttribute('aria-label') || undefined;
        }

        // What a component became in the DOM: the interactive elements under the element that carries
        // the test id, also inside its shadow root. Tells a test whether it can act on the element
        // itself or has to reach an inner input.
        const INTERACTIVE = ['input', 'select', 'textarea', 'button', 'a'];
        function innerOf(node) {
          const found = [];
          const visit = (parent, viaShadow) => {
            for (const child of parent.children) {
              if (found.length >= 6) return;
              const name = child.tagName.toLowerCase();
              const role = child.getAttribute('role');
              if (INTERACTIVE.includes(name) || role) {
                found.push(name
                  + (child.getAttribute('type') ? '[' + child.getAttribute('type') + ']' : '')
                  + (role ? '{' + role + '}' : '')
                  + (viaShadow ? '@shadow' : ''));
              }
              if (child.shadowRoot) visit(child.shadowRoot, true);
              visit(child, viaShadow);
            }
          };
          if (node.shadowRoot) visit(node.shadowRoot, true);
          visit(node, false);
          return found;
        }

        function serialize(node, shadowPath) {
          if (node.nodeType === Node.TEXT_NODE) {
            return node.textContent.replace(/\\s+/g, ' ').trim();
          }
          if (node.nodeType !== Node.ELEMENT_NODE) {
            return '';
          }
          const tag = node.tagName.toLowerCase();
          if (tag === 'script' || tag === 'style') {
            return '';
          }

          if (node.hasAttribute(TEST_ID)) {
            const rect = node.getBoundingClientRect();
            candidates.push({
              testId: node.getAttribute(TEST_ID),
              tag,
              type: node.getAttribute('type') || undefined,
              label: labelOf(node),
              placeholder: node.getAttribute('placeholder') || undefined,
              text: ['input', 'select', 'textarea'].includes(tag) ? undefined : shortText(node) || undefined,
              visible: rect.width > 0 && rect.height > 0,
              shadowPath,
              role: node.getAttribute('role') || undefined,
              shadow: Boolean(node.shadowRoot),
              inner: INTERACTIVE.includes(tag) ? undefined : innerOf(node)
            });
          }

          const attributes = Array.from(node.attributes)
            .map(attribute => `${attribute.name}="${escapeAttribute(attribute.value)}"`)
            .join(' ');
          let html = `<${tag}${attributes ? ' ' + attributes : ''}>`;
          if (node.shadowRoot) {
            const inner = shadowPath.concat(tag);
            html += '<shadow-root>'
              + Array.from(node.shadowRoot.childNodes).map(child => serialize(child, inner)).join('')
              + '</shadow-root>';
          }
          html += Array.from(node.childNodes).map(child => serialize(child, shadowPath)).join('');
          return html + `</${tag}>`;
        }

        // Simplified tree for building a small HTML snippet around the failure.
        // Field values are left out on purpose: they may hold data typed during the test.
        const KEEP = [TEST_ID, 'type', 'role', 'aria-label', 'placeholder', 'name', 'title'];
        function tree(node) {
          const tag = node.tagName.toLowerCase();
          if (['script', 'style', 'link', 'meta', 'head', 'noscript'].includes(tag)) {
            return null;
          }
          const a = {};
          for (const name of KEEP) {
            const value = node.getAttribute(name);
            if (value) a[name] = value.slice(0, 80);
          }
          // Ids a framework makes up ("mui-1284", ":r3:") change on every load and only mislead.
          if (node.id && !/[:]|\\d{3,}|^(mui|radix|headlessui|react)-/.test(node.id)) a.id = node.id.slice(0, 80);
          const x = Array.from(node.childNodes)
            .filter(child => child.nodeType === Node.TEXT_NODE)
            .map(child => child.textContent.trim())
            .filter(Boolean)
            .join(' ')
            .replace(/\\s+/g, ' ')
            .slice(0, 80);
          const c = [];
          if (node.shadowRoot) {
            c.push({ t: 'shadow-root', a: {}, x: '', c: Array.from(node.shadowRoot.children).map(tree).filter(Boolean) });
          }
          if (tag !== 'svg') {
            for (const child of node.children) {
              const sub = tree(child);
              if (sub) c.push(sub);
            }
          }
          return { t: tag, a, x, c };
        }

        const html = serialize(document.documentElement, []);
        return [html, JSON.stringify({ url: location.href, candidates }, null, 2), JSON.stringify(tree(document.body))];
        """;

    private static int scenarioCount = 0;

    /** Attribute that carries the test id: "testIdAttribute" in heal.config.json, data-test-id if absent. */
    private static final String TEST_ID_ATTRIBUTE = testIdAttribute();

    private static String testIdAttribute() {
        try {
            Path file = Path.of("heal.config.json");
            if (Files.exists(file)) {
                java.util.regex.Matcher matcher = java.util.regex.Pattern
                    .compile("\"testIdAttribute\"\\s*:\\s*\"([\\w:-]+)\"")
                    .matcher(Files.readString(file));
                if (matcher.find()) {
                    return matcher.group(1);
                }
            }
        } catch (Exception ignored) {
            // fall through to the default
        }
        return "data-test-id";
    }

    // After hooks run from the highest order down (default 10000). This one must run before any
    // project hook that closes the browser, or there is no page left to snapshot.
    @After(order = 20000)
    public void afterScenario(Scenario scenario) throws Exception {
        boolean always = "always".equals(System.getProperty("heal.snapshot"));
        if ((!scenario.isFailed() && !always) || !WebDriverRunner.hasWebDriverStarted()) {
            return;
        }

        java.util.List<String> snapshot = Selenide.executeJavaScript(SNAPSHOT_JS, TEST_ID_ATTRIBUTE);

        if (always) {
            // One snapshot per scenario, so verify-testids can see every state the run reached.
            Path snapshots = DIR.resolve("snapshots");
            Files.createDirectories(snapshots);
            String name = String.format("%02d-%s.json", ++scenarioCount, scenario.getName().replaceAll("[^A-Za-z0-9]+", "-"));
            Files.writeString(snapshots.resolve(name), snapshot.get(1), StandardCharsets.UTF_8);
            Path trees = DIR.resolve("trees");
            Files.createDirectories(trees);
            Files.writeString(trees.resolve(name), snapshot.get(2), StandardCharsets.UTF_8);
        }

        if (scenario.isFailed()) {
            Files.createDirectories(DIR);
            Files.writeString(DIR.resolve("failed-page.html"), snapshot.get(0), StandardCharsets.UTF_8);
            Files.writeString(DIR.resolve("failed-candidates.json"), snapshot.get(1), StandardCharsets.UTF_8);
            Files.writeString(DIR.resolve("failed-tree.json"), snapshot.get(2), StandardCharsets.UTF_8);
            Files.writeString(DIR.resolve("failed-scenario.txt"), scenario.getName(), StandardCharsets.UTF_8);
            if (WebDriverRunner.getWebDriver() instanceof TakesScreenshot camera) {
                try {
                    Files.write(DIR.resolve("failed-screen.png"), camera.getScreenshotAs(OutputType.BYTES));
                } catch (Exception ignored) {
                    // the page dumps above are what healing needs; the picture is an extra
                }
            }
        }
    }
}
