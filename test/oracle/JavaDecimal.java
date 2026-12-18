import java.math.*;
import java.util.*;

/**
 * What java.math.BigDecimal answers for the cases of java-decimal.ts, which runs this. A line in
 * holds the operation, its operands and a rounding mode ("-" where there is none); a line out the
 * result, or "error".
 */
public class JavaDecimal {
  public static void main(String[] args) {
    Scanner in = new Scanner(System.in);
    while (in.hasNextLine()) {
      String[] f = in.nextLine().split(" ");
      try {
        System.out.println(apply(f));
      } catch (ArithmeticException | NumberFormatException e) {
        System.out.println("error");
      }
    }
  }

  static Object apply(String[] f) {
    MathContext mc = MathContext.DECIMAL128;
    BigDecimal a = new BigDecimal(f[1]);
    // Scala's BigDecimal keeps the digits of a text longer than 34 digits, and computes with them.
    if (a.precision() > mc.getPrecision()) mc = new MathContext(a.precision(), RoundingMode.HALF_EVEN);
    switch (f[0]) {
      case "plus": return a.add(new BigDecimal(f[2]), mc);
      case "minus": return a.subtract(new BigDecimal(f[2]), mc);
      case "times": return a.multiply(new BigDecimal(f[2]), mc);
      case "div": return a.divide(new BigDecimal(f[2]), mc);
      case "rem": return a.remainder(new BigDecimal(f[2]), mc);
      case "pow": return a.pow(Integer.parseInt(f[2]), mc);
      case "compare": return a.compareTo(new BigDecimal(f[2]));
      case "setScale": return a.setScale(Integer.parseInt(f[2]), RoundingMode.valueOf(f[3]));
      case "plain": return a.toPlainString();
      case "text": return a;
      case "int": return a.intValue();
      case "precision": return a.precision();
      default: throw new IllegalStateException(f[0]);
    }
  }
}
