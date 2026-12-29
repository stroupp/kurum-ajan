package com.example.microui.support;

import java.io.File;
import java.net.URL;
import java.net.URLClassLoader;
import java.sql.Connection;
import java.sql.Driver;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.SQLNonTransientConnectionException;
import java.sql.SQLRecoverableException;
import java.sql.SQLTransientConnectionException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.ServiceLoader;

/**
 * Testlerin test veritabanını okuduğu yer. Yalnızca okur: SELECT dışındaki komut reddedilir, her sorgu salt okunur bir
 * işlemde çalışır ve geri alınır.
 *
 * <pre>
 *   Map&lt;String, String&gt; row = Database.findOne("limit", "SELECT DURUM FROM MUSTERI_LIMIT WHERE MUSTERI_NO = ?", no);
 *   Database.waitFor("limit", "SELECT REF FROM TALEP WHERE MUSTERI_NO = ? AND DURUM = 'ONAY'", no);   // en çok 15 saniye
 * </pre>
 *
 * Bağlantı ortam değişkenlerinden gelir; uygulama koşuda kendisi verir, CI'da siz tanımlarsınız. "limit" kaynağı için:
 * HEAL_DB_LIMIT_URL, HEAL_DB_LIMIT_USER, HEAL_DB_LIMIT_PASSWORD, HEAL_DB_LIMIT_SCHEMA. JDBC sürücüsü pom.xml'de yoksa
 * HEAL_DB_DRIVER_JAR ile gösterilen dosyadan yüklenir.
 */
public final class Database {
    private static final long WAIT_MILLIS = 15_000;
    private static final ThreadLocal<Map<String, Connection>> OPEN = ThreadLocal.withInitial(LinkedHashMap::new);
    private static final List<Connection> ALL = new ArrayList<>();
    private static Driver loaded;

    static {
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            synchronized (ALL) {
                ALL.forEach(connection -> {
                    try {
                        connection.close();
                    } catch (SQLException ignored) {
                        // süreç zaten kapanıyor
                    }
                });
            }
        }));
    }

    private Database() {
    }

    /** Uyan satırlar: kolon adı (büyük harf) ve değeri. Değerler sorguya "?" ile verilir, metne eklenmez. */
    public static List<Map<String, String>> find(String source, String sql, Object... values) {
        String text = sql.trim();
        if (!text.toUpperCase(Locale.ROOT).matches("(?s)^(SELECT|WITH)\\b.*") || text.contains(";") || text.toUpperCase(Locale.ROOT).matches("(?s).*\\bFOR\\s+UPDATE\\b.*")) {
            throw new IllegalArgumentException("HEAL-DB izin-yok: yalnızca tek bir SELECT çalıştırılır");
        }
        if (text.replaceAll("'[^']*'", "").contains("@")) {
            throw new IllegalArgumentException("HEAL-DB izin-yok: başka veritabanına bağlantı (@) kullanılamaz");
        }
        Connection connection;
        try {
            connection = connection(source);
        } catch (SQLException error) {
            throw failure("db-baglanti", source, error);
        }
        try {
            try (PreparedStatement statement = begin(connection, text)) {
                statement.setQueryTimeout(60);
                statement.setMaxRows(1000);
                for (int index = 0; index < values.length; index++) {
                    statement.setObject(index + 1, values[index]);
                }
                try (ResultSet result = statement.executeQuery()) {
                    ResultSetMetaData meta = result.getMetaData();
                    List<Map<String, String>> rows = new ArrayList<>();
                    while (result.next()) {
                        Map<String, String> row = new LinkedHashMap<>();
                        for (int column = 1; column <= meta.getColumnCount(); column++) {
                            row.put(meta.getColumnLabel(column).toUpperCase(Locale.ROOT), result.getString(column));
                        }
                        rows.add(row);
                    }
                    return rows;
                }
            } finally {
                connection.rollback();
            }
        } catch (SQLException error) {
            boolean lost = error instanceof SQLRecoverableException || error instanceof SQLNonTransientConnectionException || error instanceof SQLTransientConnectionException;
            if (lost) {
                OPEN.get().remove(source);
            }
            throw failure(lost ? "db-baglanti" : "db-hatasi", source, error);
        }
    }

    /** "db-baglanti" ortamın sorunudur, "db-hatasi" sorgunun. */
    private static IllegalStateException failure(String kind, String source, SQLException error) {
        return new IllegalStateException("HEAL-DB " + kind + ": " + source + ": " + String.valueOf(error.getMessage()).split("\\R", 2)[0], error);
    }

    /** İlk satır; uyan satır yoksa test açık bir mesajla düşer. */
    public static Map<String, String> findOne(String source, String sql, Object... values) {
        List<Map<String, String>> rows = find(source, sql, values);
        if (rows.isEmpty()) {
            throw new AssertionError("HEAL-DB veri-bulunamadi: " + source + ": " + sql);
        }
        return rows.get(0);
    }

    /** Kaydı sonradan yazan servisler için: satır görünene kadar, en çok 15 saniye bekler. */
    public static Map<String, String> waitFor(String source, String sql, Object... values) {
        long until = System.currentTimeMillis() + WAIT_MILLIS;
        while (true) {
            List<Map<String, String>> rows = find(source, sql, values);
            if (!rows.isEmpty()) {
                return rows.get(0);
            }
            if (System.currentTimeMillis() > until) {
                throw new AssertionError("HEAL-DB veri-bulunamadi: " + source + ": " + WAIT_MILLIS / 1000 + " saniyede uyan satır oluşmadı: " + sql);
            }
            try {
                Thread.sleep(500);
            } catch (InterruptedException stopped) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(stopped);
            }
        }
    }

    // ---------- bağlantı ----------

    /** Her sorgu yeni bir salt okunur işlemde çalışır: önceki sorgudan sonra yazılan kayıt da görünür. */
    private static PreparedStatement begin(Connection connection, String sql) throws SQLException {
        if (oracle(connection)) {
            // setReadOnly Oracle sürücüsünde yalnızca ipucudur; değişikliği sunucunun kendisi reddetsin.
            try (Statement statement = connection.createStatement()) {
                statement.execute("SET TRANSACTION READ ONLY");
            }
        }
        return connection.prepareStatement(sql);
    }

    private static Connection connection(String source) throws SQLException {
        Connection connection = OPEN.get().get(source);
        if (connection != null && !connection.isClosed()) {
            return connection;
        }
        String prefix = "HEAL_DB_" + source.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]", "_") + "_";
        String url = setting(prefix + "URL");
        Properties user = new Properties();
        user.setProperty("user", setting(prefix + "USER"));
        user.setProperty("password", setting(prefix + "PASSWORD"));
        connection = driver(url).connect(url, user);
        if (connection == null) {
            throw new SQLException("bu adrese uygun JDBC sürücüsü yok");
        }
        connection.setReadOnly(true);
        connection.setAutoCommit(false);
        String schema = System.getenv(prefix + "SCHEMA");
        try (Statement statement = connection.createStatement()) {
            if (oracle(connection)) {
                statement.execute("ALTER SESSION SET NLS_DATE_FORMAT = 'YYYY-MM-DD HH24:MI:SS' NLS_NUMERIC_CHARACTERS = '.,'");
            }
            if (schema != null && schema.matches("[A-Za-z0-9_$#]+")) {
                statement.execute(oracle(connection) ? "ALTER SESSION SET CURRENT_SCHEMA = " + schema : "SET SCHEMA " + schema);
            }
        }
        connection.commit();
        OPEN.get().put(source, connection);
        synchronized (ALL) {
            ALL.add(connection);
        }
        return connection;
    }

    private static boolean oracle(Connection connection) throws SQLException {
        return connection.getMetaData().getURL().startsWith("jdbc:oracle:");
    }

    private static synchronized Driver driver(String url) throws SQLException {
        try {
            return DriverManager.getDriver(url);
        } catch (SQLException notOnClasspath) {
            if (loaded == null) {
                String jar = setting("HEAL_DB_DRIVER_JAR");
                try {
                    URLClassLoader loader = new URLClassLoader(new URL[] {new File(jar).toURI().toURL()}, ClassLoader.getPlatformClassLoader());
                    loaded = ServiceLoader.load(Driver.class, loader).findFirst().orElseThrow(() -> new SQLException("dosyada JDBC sürücüsü yok: " + jar));
                } catch (java.net.MalformedURLException error) {
                    throw new SQLException("JDBC sürücüsü yüklenemedi: " + jar, error);
                }
            }
            return loaded;
        }
    }

    private static String setting(String key) throws SQLException {
        String value = System.getenv(key);
        if (value == null || value.isBlank()) {
            throw new SQLException(key + " tanımlı değil (Ayarlar, Veritabanı)");
        }
        return value.trim();
    }
}
