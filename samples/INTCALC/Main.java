import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.math.RoundingMode;

/** Reference Java twin of INTCALC.cbl. COBOL COMPUTE without ROUNDED truncates, so RoundingMode.DOWN. */
public class Main {
    static BigDecimal interest(BigDecimal balance, BigDecimal rate) {
        BigDecimal factor = balance.compareTo(new BigDecimal("100000")) > 0
                ? new BigDecimal("1.05") : BigDecimal.ONE;
        return balance.multiply(rate).multiply(factor).setScale(2, RoundingMode.DOWN);
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        BigDecimal balance = new BigDecimal(in.readLine().trim()).setScale(2, RoundingMode.DOWN);
        BigDecimal rate = new BigDecimal(in.readLine().trim()).setScale(6, RoundingMode.DOWN);
        System.out.println(interest(balance, rate).toPlainString());
    }
}
