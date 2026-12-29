#!/usr/bin/env node
// Sets up a Selenide + Cucumber test project, or completes one that exists. Every file is written
// only when it is missing, so the command can be repeated; nothing that is there is changed.
//
//   node tools/iskelet.mjs --paket com.ornek.testler [--tarayici chrome|edge] [--yonlendirme yol|hash] [--ad <name>] [--veritabani]
//
// A project that already has a Cucumber runner keeps its own package, layout and pom.xml; it only
// gets the helpers the kit needs, and what is missing in its pom.xml is reported.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config, configFile, journal, kitRoot, loadEnv, parseArgs, startRun, testsRoot } from './lib.mjs';

loadEnv();
startRun('iskelet');
const { options } = parseArgs();
const settings = config();
const KIT_PACKAGE = 'com.example.microui';
const kitJava = path.join(kitRoot, 'src', 'test', 'java', ...KIT_PACKAGE.split('.'));
const written = [];
const kept = [];
const notes = [];

function javaFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) javaFiles(path.join(dir, entry.name), out);
    else if (entry.name.endsWith('.java')) out.push({ file: path.join(dir, entry.name), source: readFileSync(path.join(dir, entry.name), 'utf8') });
  }
  return out;
}
const packageOf = source => /^\s*package\s+([\w.]+)\s*;/m.exec(source)?.[1];

function put(relative, text) {
  const file = path.join(testsRoot, relative);
  if (existsSync(file)) { kept.push(relative); return; }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
  written.push(relative);
}

const existing = javaFiles(path.join(testsRoot, settings.javaTestRoot));
const runner = existing.find(({ source }) => /@CucumberOptions|AbstractTestNGCucumberTests|@IncludeEngines\("cucumber"\)|GLUE_PROPERTY_NAME/.test(source));
// The steps' package is the one the runner surely looks at.
const glue = runner && (/glue\s*=\s*\{?\s*"([\w.]+)"|GLUE_PROPERTY_NAME\s*,\s*value\s*=\s*"([\w.]+)"/.exec(runner.source)?.slice(1).find(Boolean) ?? packageOf(runner.source));
const base = glue ?? options.paket;
if (typeof base !== 'string' || !/^[a-z_][\w]*(\.[a-z_][\w]*)+$/.test(base)) {
  console.error('Kullanım: node tools/iskelet.mjs --paket com.ornek.testler [--tarayici chrome|edge] [--yonlendirme yol|hash]');
  process.exit(2);
}
const javaRoot = path.posix.join(settings.javaTestRoot, ...base.split('.'));
const attribute = settings.testIdAttribute;
const fromKit = relative => {
  const file = path.join(kitJava, relative);
  if (!existsSync(file)) throw new Error(`kit dosyası eksik: ${relative}`);
  return readFileSync(file, 'utf8').replaceAll(KIT_PACKAGE, base);
};
const has = pattern => existing.some(({ source }) => pattern.test(source));

// ---------- helpers every project needs ----------
if (has(/failed-candidates\.json/)) kept.push('FailureHooks (projede var)');
else put(`${javaRoot}/hooks/FailureHooks.java`, fromKit('hooks/FailureHooks.java'));
if (has(/__healCalls/)) kept.push('ServiceCalls (projede var)');
else put(`${javaRoot}/hooks/ServiceCalls.java`, fromKit('hooks/ServiceCalls.java'));
if (has(/shadowDeepCss/) && has(/byTestId/)) kept.push('byTestId yardımcısı (projede var)');
else put(`${javaRoot}/support/Shell.java`, fromKit('support/Shell.java'));

// Tests read the database through this class; it only runs SELECT.
if (options.veritabani) {
  if (has(/HEAL_DB_DRIVER_JAR/)) kept.push('Database (projede var)');
  else put(`${javaRoot}/support/Database.java`, fromKit('support/Database.java'));
}
// A project of its own may keep one browser open on purpose; only the kit's own projects get a clean one per scenario.
if (!has(/closeWebDriver\(\)/) && (!runner || has(/@Given\("uygulama açılır"\)/))) put(`${javaRoot}/hooks/BrowserHooks.java`, fromKit('hooks/BrowserHooks.java'));

if (!existsSync(configFile)) put('heal.config.json', `${JSON.stringify({ testIdAttribute: attribute, testIdFormat: settings.testIdFormat, testIdPrefix: settings.testIdPrefix }, null, 2)}\n`);
const ignoreFile = path.join(testsRoot, '.gitignore');
const ignored = existsSync(ignoreFile) ? readFileSync(ignoreFile, 'utf8').split(/\r?\n/).map(line => line.trim().replace(/^\//, '').replace(/\/$/, '')) : [];
const missing = ['target/', 'build/', 'heal-logs/', 'heal-gunluk.jsonl', 'heal-bilesenler.json', 'heal.env', 'engeller.md', 'otomasyon/plan.json', 'otomasyon/takilan/', 'otomasyon/rapor/'].filter(line => !ignored.includes(line.replace(/\/$/, '')));
if (missing.length) {
  const body = existsSync(ignoreFile) ? readFileSync(ignoreFile, 'utf8') : '';
  appendFileSync(ignoreFile, `${body && !body.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`, 'utf8');
  written.push(`.gitignore (${missing.length} satır)`);
}

// ---------- a new project ----------
const pom = path.join(testsRoot, 'pom.xml');
if (existsSync(pom)) {
  const xml = readFileSync(pom, 'utf8');
  const absent = ['selenide', 'cucumber-java'].filter(name => !xml.includes(`<artifactId>${name}</artifactId>`));
  if (absent.length) notes.push(`pom.xml içinde şu bağımlılıklar görünmüyor: ${absent.join(', ')}. Üst pom'dan gelmiyorlarsa ekleyin.`);
  kept.push('pom.xml');
} else if (existsSync(path.join(testsRoot, 'build.gradle')) || existsSync(path.join(testsRoot, 'build.gradle.kts'))) {
  notes.push('Gradle projesi: heal.config.json içindeki testCommand ve tagArgument alanlarını projenin komutuna göre doldurun.');
} else {
  put('pom.xml', pomXml());
  put('run-tests.cmd', readFileSync(path.join(kitRoot, 'run-tests.cmd'), 'utf8'));
}
if (!runner) {
  put(`${javaRoot}/RunCucumberTest.java`, fromKit('RunCucumberTest.java').replace(/features = "[^"]*"/, `features = "${settings.featureRoot}/features"`));
  put(`${javaRoot}/support/TestUser.java`, testUser());
  put(`${javaRoot}/pages/AppPage.java`, appPage());
  put(`${javaRoot}/steps/AppSteps.java`, appSteps());
  put(`${settings.featureRoot}/features/giris.feature`, '@giris\nFeature: Uygulamanın açılması\n\n  @smoke\n  Scenario: Uygulama açılır\n    Given uygulama açılır\n    Then uygulama ekrandadır\n');
  put(`${settings.featureRoot}/cucumber.properties`, '# Sonuçlar dışarıya gönderilmez.\ncucumber.publish.enabled=false\ncucumber.publish.quiet=true\n');
}

journal({ tool: 'iskelet', yeni: !runner, written: written.length });
console.log(JSON.stringify({ yeni: !runner, paket: base, yazilan: written, var: kept, notlar: notes }, null, 2));

// ---------- texts ----------

function pomXml() {
  const [group, name] = [base, String(options.ad ?? path.basename(testsRoot)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ui-testleri'];
  const dependency = (g, a, v) => `    <dependency>\n      <groupId>${g}</groupId>\n      <artifactId>${a}</artifactId>\n      <version>${v}</version>\n      <scope>test</scope>\n    </dependency>\n`;
  return `<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>

  <groupId>${group}</groupId>
  <artifactId>${name}</artifactId>
  <version>0.0.1</version>

  <properties>
    <maven.compiler.release>17</maven.compiler.release>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
    <cucumber.version>7.15.0</cucumber.version>
    <selenide.version>7.8.1</selenide.version>
    <testng.version>7.10.2</testng.version>
    <!-- APP_URL ortam değişkeni varsa o kullanılır (AppPage). -->
    <app.url>http://127.0.0.1:5173/</app.url>
    <browser>${options.tarayici === 'edge' ? 'edge' : 'chrome'}</browser>
    <headless>true</headless>
  </properties>

  <dependencies>
${dependency('com.codeborne', 'selenide', '${selenide.version}')}${dependency('io.cucumber', 'cucumber-java', '${cucumber.version}')}${dependency('io.cucumber', 'cucumber-testng', '${cucumber.version}')}${dependency('org.testng', 'testng', '${testng.version}')}${dependency('org.slf4j', 'slf4j-simple', '2.0.13')}  </dependencies>

  <build>
    <plugins>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-compiler-plugin</artifactId>
        <version>3.13.0</version>
      </plugin>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-surefire-plugin</artifactId>
        <version>3.2.5</version>
        <configuration>
          <includes>
            <include>**/*Test.java</include>
          </includes>
          <systemPropertyVariables>
            <selenide.browser>\${browser}</selenide.browser>
            <selenide.headless>\${headless}</selenide.headless>
            <selenide.browserSize>1440x900</selenide.browserSize>
            <selenide.timeout>10000</selenide.timeout>
            <selenide.screenshots>false</selenide.screenshots>
            <selenide.savePageSource>false</selenide.savePageSource>
            <app.url>\${app.url}</app.url>
          </systemPropertyVariables>
        </configuration>
      </plugin>
    </plugins>
  </build>
</project>
`;
}

function testUser() {
  return `package ${base}.support;

/** Test kullanıcısı. Bilgiler ortam değişkeninden gelir; koda, loga ve rapora yazılmaz. */
public final class TestUser {
    private TestUser() {
    }

    public static String name() {
        return required("APP_USERNAME");
    }

    public static String password() {
        return required("APP_PASSWORD");
    }

    private static String required(String key) {
        String value = System.getenv(key);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException(key + " tanımlı değil: test kullanıcısını ayarlardan girin");
        }
        return value;
    }
}
`;
}

function appPage() {
  return `package ${base}.pages;

import static com.codeborne.selenide.Condition.visible;
import static com.codeborne.selenide.Selenide.$;
import static com.codeborne.selenide.Selenide.open;

/** Uygulamanın açılması, giriş ve sayfalar arasında gezinme. */
public class AppPage {
    /** Adresler "#/sayfa" biçimindeyse "#", değilse boş. */
    private static final String ROUTE_PREFIX = "${options.yonlendirme === 'hash' ? '#' : ''}";

    /** Uygulamayı açar. Giriş ekranı varsa burada TestUser ile giriş yapılır. */
    public void openApp() {
        open(baseUrl());
        $("body").shouldBe(visible);
    }

    /** Uygulama açıkken bir sayfanın adresine gider, örneğin "/limitler". */
    public void openPage(String route) {
        String base = baseUrl().replaceAll("[#/]+$", "");
        // Uygulamanın adresi kökünü ("/portal") zaten içeriyorsa sayfa adresindeki aynı kök yinelenmez.
        String root = java.net.URI.create(base).getPath();
        if (!root.isEmpty() && (route.equals(root) || route.startsWith(root + "/"))) base = base.substring(0, base.length() - root.length());
        open(base + (ROUTE_PREFIX.isEmpty() ? "" : "/" + ROUTE_PREFIX) + route);
    }

    public void shouldBeOpen() {
        $("body").shouldBe(visible);
    }

    private static String baseUrl() {
        String fromEnvironment = System.getenv("APP_URL");
        return fromEnvironment != null && !fromEnvironment.isBlank() ? fromEnvironment : System.getProperty("app.url");
    }
}
`;
}

function appSteps() {
  return `package ${base}.steps;

import ${base}.pages.AppPage;
import io.cucumber.java.en.Given;
import io.cucumber.java.en.Then;
import io.cucumber.java.en.When;

public class AppSteps {
    private final AppPage app = new AppPage();

    @Given("uygulama açılır")
    public void uygulamaAcilir() {
        app.openApp();
    }

    @When("{string} adresine gidilir")
    public void adreseGidilir(String route) {
        app.openPage(route);
    }

    @Then("uygulama ekrandadır")
    public void uygulamaEkrandadir() {
        app.shouldBeOpen();
    }
}
`;
}
