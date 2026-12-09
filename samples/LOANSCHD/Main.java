import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * Reference Java twin of LOANSCHD.cbl.
 * - WS-MRATE PIC 9V9(5): the monthly rate is truncated to 5 decimals before use.
 * - COMPUTE ... ROUNDED rounds half away from zero (HALF_UP for these positive values).
 * - COMPUTE without ROUNDED (the loyalty discount) truncates to 2 decimals.
 * - BALANCE-DUE PIC 9(7)V99 is unsigned: MOVE drops the sign, so an overpayment prints as a positive amount.
 * - WS-RUN PIC 9(3) is displayed with leading zeros (compared numerically by the harness).
 */
public class Main {
    static final BigDecimal TWELVE_HUNDRED = new BigDecimal("1200");

    static BigDecimal cut(BigDecimal v) {
        return v.setScale(2, RoundingMode.DOWN);
    }

    static BigDecimal monthlyInterest(BigDecimal balance, BigDecimal monthlyRate, int month) {
        BigDecimal interest = balance.multiply(monthlyRate).setScale(2, RoundingMode.HALF_UP);
        if (month > 24) return cut(interest.multiply(new BigDecimal("0.75")));
        if (month > 12) return cut(interest.multiply(new BigDecimal("0.90")));
        return interest;
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        BigDecimal balance = cut(new BigDecimal(in.readLine().trim()));
        BigDecimal rate = cut(new BigDecimal(in.readLine().trim()));
        BigDecimal payment = cut(new BigDecimal(in.readLine().trim()));
        int months = new BigDecimal(in.readLine().trim()).intValue();
        BigDecimal monthlyRate = rate.divide(TWELVE_HUNDRED, 5, RoundingMode.DOWN);

        BigDecimal totalInterest = new BigDecimal("0.00");
        int run = 0;
        for (int m = 1; m <= months && balance.signum() > 0; m++) {
            BigDecimal interest = monthlyInterest(balance, monthlyRate, m);
            totalInterest = totalInterest.add(interest);
            balance = balance.add(interest).subtract(payment);
            run++;
        }

        System.out.println(totalInterest.toPlainString());
        System.out.println(balance.abs().toPlainString());
        System.out.println(run);
    }
}
