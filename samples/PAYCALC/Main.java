import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.math.RoundingMode;

/** Reference Java twin of PAYCALC.cbl. Every COMPUTE without ROUNDED truncates to the target PIC (2 decimals). */
public class Main {
    static final BigDecimal FORTY = new BigDecimal("40");

    static BigDecimal cut(BigDecimal v) {
        return v.setScale(2, RoundingMode.DOWN);
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        BigDecimal hours = cut(new BigDecimal(in.readLine().trim()));
        BigDecimal rate = cut(new BigDecimal(in.readLine().trim()));

        BigDecimal gross;
        if (hours.compareTo(FORTY) > 0) {
            BigDecimal ot = cut(hours.subtract(FORTY));
            gross = cut(FORTY.multiply(rate).add(ot.multiply(rate).multiply(new BigDecimal("1.5"))));
        } else {
            gross = cut(hours.multiply(rate));
        }

        BigDecimal tax;
        if (gross.compareTo(new BigDecimal("2000")) > 0) {
            tax = cut(gross.subtract(new BigDecimal("2000")).multiply(new BigDecimal("0.20")).add(new BigDecimal("150")));
        } else if (gross.compareTo(new BigDecimal("500")) > 0) {
            tax = cut(gross.subtract(new BigDecimal("500")).multiply(new BigDecimal("0.10")));
        } else {
            tax = new BigDecimal("0.00");
        }
        BigDecimal net = cut(gross.subtract(tax));

        System.out.println(gross.toPlainString());
        System.out.println(tax.toPlainString());
        System.out.println(net.toPlainString());
    }
}
