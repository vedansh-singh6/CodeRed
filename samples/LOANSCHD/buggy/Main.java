import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;

/**
 * Plausible but wrong translation of LOANSCHD, written by the team to show the kind of
 * first attempt an LLM tends to produce. It reads well and compiles, but:
 * - keeps the monthly rate at full precision (COBOL truncates it to 5 decimals),
 * - rounds the loyalty discount (COBOL truncates it),
 * - prints the balance with its sign (COBOL's BALANCE-DUE is unsigned).
 * Not a recorded Gemini output.
 */
public class Main {
    static BigDecimal monthlyInterest(BigDecimal balance, BigDecimal annualRatePercent, int month) {
        BigDecimal monthlyRate = annualRatePercent.divide(new BigDecimal("1200"), MathContext.DECIMAL128);
        BigDecimal interest = balance.multiply(monthlyRate).setScale(2, RoundingMode.HALF_UP);
        if (month > 24) interest = interest.multiply(new BigDecimal("0.75"));
        else if (month > 12) interest = interest.multiply(new BigDecimal("0.90"));
        return interest.setScale(2, RoundingMode.HALF_UP);
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        BigDecimal balance = new BigDecimal(in.readLine().trim());
        BigDecimal rate = new BigDecimal(in.readLine().trim());
        BigDecimal payment = new BigDecimal(in.readLine().trim());
        int months = Integer.parseInt(in.readLine().trim());

        BigDecimal totalInterest = BigDecimal.ZERO.setScale(2);
        int monthsRun = 0;
        for (int m = 1; m <= months && balance.compareTo(BigDecimal.ZERO) > 0; m++) {
            BigDecimal interest = monthlyInterest(balance, rate, m);
            totalInterest = totalInterest.add(interest);
            balance = balance.add(interest).subtract(payment);
            monthsRun++;
        }

        System.out.println(totalInterest.toPlainString());
        System.out.println(balance.toPlainString());
        System.out.println(monthsRun);
    }
}
