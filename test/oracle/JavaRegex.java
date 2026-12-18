import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;

/**
 * What java.util.regex answers for the cases of java-regex.ts, which runs this. A line in holds the
 * pattern, flags, input and replacement; a line out "ok", the matches, the parts of a split and the
 * replaced text (or "error"), or only "error" for a pattern Java refuses. Every text is its UTF-16 units in hex, after a "_".
 */
public class JavaRegex {
  static String hex(String s) {
    StringBuilder out = new StringBuilder("_");
    for (char c : s.toCharArray()) out.append(String.format("%04x", (int) c));
    return out.toString();
  }

  static String text(String hex) {
    StringBuilder out = new StringBuilder();
    for (int i = 1; i < hex.length(); i += 4) out.append((char) Integer.parseInt(hex.substring(i, i + 4), 16));
    return out.toString();
  }

  public static void main(String[] args) {
    Scanner in = new Scanner(System.in, StandardCharsets.US_ASCII);
    while (in.hasNextLine()) {
      String[] f = in.nextLine().split(" ");
      String flags = text(f[1]);
      // feel-scala's `matches` and `replace`: s, m, i and x.
      int bits = (flags.contains("s") ? Pattern.DOTALL : 0) | (flags.contains("m") ? Pattern.MULTILINE : 0)
          | (flags.contains("i") ? Pattern.CASE_INSENSITIVE : 0) | (flags.contains("x") ? Pattern.COMMENTS : 0);
      try {
        Pattern p = Pattern.compile(text(f[0]), bits);
        String input = text(f[2]);
        Matcher m = p.matcher(input);
        List<String> matches = new ArrayList<>();
        while (m.find()) matches.add(hex(m.group()));
        List<String> parts = new ArrayList<>();
        for (String part : p.split(input, -1)) parts.add(hex(part));
        String replaced;
        try {
          replaced = hex(p.matcher(input).replaceAll(text(f[3])));
        } catch (RuntimeException e) {
          replaced = "error";
        }
        System.out.println("ok " + String.join(",", matches) + " " + String.join(",", parts) + " " + replaced);
      } catch (PatternSyntaxException e) {
        System.out.println("error");
      }
    }
  }
}
