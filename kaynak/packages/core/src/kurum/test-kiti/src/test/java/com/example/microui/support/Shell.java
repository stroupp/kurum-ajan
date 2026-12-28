package com.example.microui.support;

import static com.codeborne.selenide.Selectors.shadowCss;
import static com.codeborne.selenide.Selectors.shadowDeepCss;
import static com.codeborne.selenide.Selenide.$;

import com.codeborne.selenide.SelenideElement;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The only place that knows how the shell hosts micro apps.
 * Page Objects call these helpers instead of writing shadow selectors themselves.
 */
public final class Shell {
    /** Attribute that carries the test id. Set "testIdAttribute" in heal.config.json to change it. */
    public static final String TEST_ID_ATTRIBUTE = testIdAttribute();

    private Shell() {
    }

    /** Finds an element by test id anywhere on the page, through any number of open shadow roots. */
    public static SelenideElement byTestId(String testId) {
        return $(shadowDeepCss("[" + TEST_ID_ATTRIBUTE + "='" + testId + "']"));
    }

    /** Finds an element directly inside one micro app's shadow root (not inside nested components). */
    public static SelenideElement inMicroApp(String microAppTag, String css) {
        return $(shadowCss(css, microAppTag));
    }

    /** Reads "testIdAttribute" from heal.config.json in the project root; data-test-id if absent. */
    static String testIdAttribute() {
        try {
            Path file = Path.of("heal.config.json");
            if (Files.exists(file)) {
                Matcher matcher = Pattern.compile("\"testIdAttribute\"\\s*:\\s*\"([\\w:-]+)\"").matcher(Files.readString(file));
                if (matcher.find()) {
                    return matcher.group(1);
                }
            }
        } catch (Exception ignored) {
            // fall through to the default
        }
        return "data-test-id";
    }
}
