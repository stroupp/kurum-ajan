package com.example.ornek.steps;

import com.example.ornek.pages.TransferPage;
import io.cucumber.java.en.Given;
import io.cucumber.java.en.Then;
import io.cucumber.java.en.When;

public class TransferSteps {
    private final TransferPage sayfa = new TransferPage();

    @Given("transfer sayfasi acik")
    public void sayfaAcik() {
        sayfa.openPage();
    }

    @When("{string} alicisina {int} TL gonderilir")
    public void gonderilir(String alici, Integer tutar) {
        sayfa.gonder(alici, String.valueOf(tutar));
    }

    @Then("onay gorunur")
    public void onayGorunur() {
        sayfa.onayGorunmeli();
    }
}
