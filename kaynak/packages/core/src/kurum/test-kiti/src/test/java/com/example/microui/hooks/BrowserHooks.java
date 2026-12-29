package com.example.microui.hooks;

import com.codeborne.selenide.Selenide;
import com.codeborne.selenide.WebDriverRunner;
import io.cucumber.java.After;

/** Every scenario starts in a clean browser: a login, a cookie or a half-filled form never reaches the next one. */
public class BrowserHooks {
    // After hooks run from the highest order down; the ones that save the page (20000) come first.
    @After(order = 100)
    public void closeBrowser() {
        if (WebDriverRunner.hasWebDriverStarted()) {
            Selenide.closeWebDriver();
        }
    }
}
