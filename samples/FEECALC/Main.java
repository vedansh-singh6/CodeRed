import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.math.RoundingMode;

/** Reference Java twin of FEECALC.cbl. COBOL ROUNDED (default) rounds half away from zero: HALF_UP for positives. */
public class Main {
    static BigDecimal fee(BigDecimal amount) {
        if (amount.compareTo(new BigDecimal("1000")) < 0) {
            return new BigDecimal("15.00");
        }
        if (amount.compareTo(new BigDecimal("50000")) < 0) {
            return amount.multiply(new BigDecimal("0.012")).setScale(2, RoundingMode.HALF_UP);
        }
        BigDecimal fee = amount.multiply(new BigDecimal("0.008")).setScale(2, RoundingMode.HALF_UP);
        return fee.compareTo(new BigDecimal("500")) > 0 ? new BigDecimal("500.00") : fee;
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        BigDecimal amount = new BigDecimal(in.readLine().trim()).setScale(2, RoundingMode.DOWN);
        System.out.println(fee(amount).toPlainString());
    }
}
