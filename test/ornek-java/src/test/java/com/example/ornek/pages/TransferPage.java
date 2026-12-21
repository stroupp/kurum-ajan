package com.example.ornek.pages;

import static com.codeborne.selenide.Condition.visible;
import static com.codeborne.selenide.Selenide.$;
import static com.codeborne.selenide.Selenide.open;

public class TransferPage {
    private static final String ADRES = "http://localhost:8080/transfer";

    public void openPage() {
        open(ADRES);
        $("#transfer").shouldBe(visible);
    }

    public void gonder(String alici, String tutar) {
        $("#alici").setValue(alici);
        $("#tutar").setValue(tutar);
        $("#gonder").click();
    }

    public void onayGorunmeli() {
        $("#onay").shouldBe(visible);
    }
}
