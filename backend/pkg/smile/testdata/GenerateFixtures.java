import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.dataformat.smile.SmileFactory;
import com.fasterxml.jackson.dataformat.smile.SmileGenerator;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

// Writes each fixture as <name>.smile with Jackson's Smile encoder and <name>.json with its JSON
// encoder, from the same value. The fixtures were generated with Jackson 2.23.1 on JDK 21:
//
//   java -cp 'lib/*' GenerateFixtures.java .
//
// where lib/ holds jackson-core, jackson-databind, jackson-annotations and
// jackson-dataformat-smile.
public class GenerateFixtures {
    public static void main(String[] args) throws Exception {
        Path out = Path.of(args[0]);
        Files.createDirectories(out);

        write(out, "scalars", new SmileFactory(), scalars());
        write(out, "shared-strings",
                SmileFactory.builder().enable(SmileGenerator.Feature.CHECK_SHARED_STRING_VALUES).build(),
                sharedStrings());
        write(out, "raw-binary",
                SmileFactory.builder().disable(SmileGenerator.Feature.ENCODE_BINARY_AS_7BIT).build(),
                binaries());
    }

    static void write(Path out, String name, SmileFactory factory, Object value) throws Exception {
        Files.write(out.resolve(name + ".smile"), new ObjectMapper(factory).writeValueAsBytes(value));
        Files.writeString(out.resolve(name + ".json"), new ObjectMapper().writeValueAsString(value) + "\n");
    }

    static String repeat(String s, int times) {
        return s.repeat(times);
    }

    static Map<String, Object> scalars() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("null", null);
        m.put("true", true);
        m.put("false", false);
        m.put("", "empty property name");
        m.put("emptyString", "");

        m.put("smallInts", List.of(-16, -1, 0, 1, 15));
        m.put("ints", List.of(16, -17, 300, -300, Integer.MAX_VALUE, Integer.MIN_VALUE));
        m.put("longs", List.of(1L << 40, -(1L << 40), Long.MAX_VALUE, Long.MIN_VALUE));
        m.put("bigIntegers", List.of(
                BigInteger.ZERO,
                BigInteger.ONE.negate(),
                BigInteger.valueOf(127),
                BigInteger.valueOf(128),
                BigInteger.valueOf(-128),
                BigInteger.valueOf(-129),
                BigInteger.TWO.pow(64).add(BigInteger.ONE),
                BigInteger.TWO.pow(70).negate(),
                new BigInteger("389457938457983475983475983465349857348975983465438967598347589345793485634896534897534985734985734985634985")));
        m.put("floats", List.of(29.951f, -29.951f, 0.0f, Float.MIN_VALUE, Float.MAX_VALUE, 1.0e-10f));
        m.put("doubles", List.of(-29.951, 0.1, 1e300, Double.MIN_VALUE, Double.MAX_VALUE, -0.000123));
        m.put("bigDecimals", List.of(
                new BigDecimal("123.45"),
                new BigDecimal("-0.000001234"),
                new BigDecimal("0.0000001234"),
                new BigDecimal("1E+3"),
                new BigDecimal("1.5E-10"),
                new BigDecimal("0.00"),
                new BigDecimal("0E+3"),
                new BigDecimal("12345678901234567890.123456789"),
                new BigDecimal("-7")));

        m.put("tinyAscii", "a");
        m.put("tinyAsciiMax", repeat("b", 32));
        m.put("shortAsciiMin", repeat("c", 33));
        m.put("shortAsciiMax", repeat("d", 64));
        m.put("longAscii", repeat("e", 65));
        m.put("tinyUnicodeMin", "é");
        m.put("tinyUnicodeMax", repeat("é", 16) + "f");
        m.put("shortUnicodeMin", repeat("é", 17));
        m.put("shortUnicodeMax", repeat("é", 32) + "g");
        m.put("longUnicode", repeat("日本語", 30));
        m.put("emoji", "smile 😀");

        m.put(repeat("n", 64), "longest short ASCII name");
        m.put(repeat("o", 65), "long ASCII name");
        m.put(repeat("ü", 28) + "x", "longest short Unicode name");
        m.put(repeat("ü", 29), "long Unicode name");

        List<byte[]> binaries = new ArrayList<>();
        for (int length : new int[] {0, 1, 6, 7, 8, 13, 14, 15, 100}) {
            byte[] b = new byte[length];
            for (int i = 0; i < length; i++) {
                b[i] = (byte) (i * 37 + 255);
            }
            binaries.add(b);
        }
        m.put("binary", binaries);

        m.put("emptyArray", List.of());
        m.put("emptyObject", Map.of());
        Object nested = "bottom";
        for (int i = 0; i < 50; i++) {
            nested = i % 2 == 0 ? List.of(nested) : Map.of("level" + i, nested);
        }
        m.put("nested", nested);
        return m;
    }

    // Enough distinct names and values to overflow both 1024-entry back-reference tables, with
    // repeats that refer back before and after the tables start over.
    static List<Object> sharedStrings() {
        List<Object> items = new ArrayList<>();
        for (int i = 0; i < 1200; i++) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("k" + (i % 1100), "v" + (i % 1050));
            m.put("r", "r" + (i % 200));
            m.put("ю" + (i % 40), i % 3 == 0 ? "первый" : "второй");
            items.add(m);
        }
        return items;
    }

    static List<Object> binaries() {
        List<Object> items = new ArrayList<>();
        for (int length : new int[] {0, 1, 7, 64, 300}) {
            byte[] b = new byte[length];
            for (int i = 0; i < length; i++) {
                b[i] = (byte) (i * 11 + 0xF8);
            }
            items.add(b);
        }
        items.add("text after binary".getBytes(StandardCharsets.UTF_8));
        return items;
    }
}
