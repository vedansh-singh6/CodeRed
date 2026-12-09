import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * Reference Java twin of ACCTFEE.cbl, written by the team. It translates only the live logic:
 * the retired OLD-FEE-CALC paragraph, the unused fields and the paper-statement branch that
 * can never run are left out, which is what Ghost Logic elimination proposes.
 */
public class Main {
    static final int FREE_TRANSACTIONS = 20;

    static BigDecimal maintenanceFee(BigDecimal balance, int ageMonths) {
        if (balance.compareTo(new BigDecimal("5000")) >= 0) return BigDecimal.ZERO.setScale(2);
        if (ageMonths < 6) return BigDecimal.ZERO.setScale(2);
        // COMPUTE ... ROUNDED: half away from zero, the result is never negative here
        return new BigDecimal("12.00").subtract(balance.multiply(new BigDecimal("0.0015"))).setScale(2, RoundingMode.HALF_UP);
    }

    static BigDecimal transactionFee(int transactions) {
        if (transactions <= FREE_TRANSACTIONS) return BigDecimal.ZERO.setScale(2);
        return new BigDecimal(transactions - FREE_TRANSACTIONS).multiply(new BigDecimal("0.35")).setScale(2, RoundingMode.DOWN);
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        BigDecimal balance = new BigDecimal(in.readLine().trim()).setScale(2, RoundingMode.DOWN);
        int transactions = new BigDecimal(in.readLine().trim()).intValue();
        int age = new BigDecimal(in.readLine().trim()).intValue();
        BigDecimal maint = maintenanceFee(balance, age);
        BigDecimal txn = transactionFee(transactions);
        System.out.println(maint.toPlainString());
        System.out.println(txn.toPlainString());
        System.out.println(maint.add(txn).toPlainString());
    }
}
