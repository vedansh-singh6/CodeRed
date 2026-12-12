import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Scanner;

public class Main {

    public record ScheduleResult(BigDecimal totalInterest, BigDecimal balanceDue, int monthsRun) {}

    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        if (!scanner.hasNext()) {
            return;
        }

        BigDecimal principal = new BigDecimal(scanner.next());
        BigDecimal annualRate = new BigDecimal(scanner.next());
        BigDecimal payment = new BigDecimal(scanner.next());
        int months = scanner.nextInt();

        ScheduleResult result = calculateLoanSchedule(principal, annualRate, payment, months);

        System.out.println(result.totalInterest().setScale(2, RoundingMode.HALF_UP).toPlainString());
        System.out.println(result.balanceDue().setScale(2, RoundingMode.HALF_UP).toPlainString());
        System.out.println(result.monthsRun());
    }

    /**
     * Calculates the loan schedule matching the COBOL LOANSCHD business logic:
     * - Monthly interest rate is truncated to 5 decimal places.
     * - Monthly interest is rounded to 2 decimal places.
     * - Loyalty discounts truncate to 2 decimal places.
     * - Schedule terminates early if balance is paid off (<= 0).
     * - Unsigned balance due drops any negative sign on overpayment.
     */
    public static ScheduleResult calculateLoanSchedule(
            BigDecimal principal,
            BigDecimal annualRate,
            BigDecimal monthlyPayment,
            int maxMonths) {

        BigDecimal balance = principal.setScale(2, RoundingMode.DOWN);
        BigDecimal rate = annualRate.setScale(2, RoundingMode.DOWN);
        BigDecimal payment = monthlyPayment.setScale(2, RoundingMode.DOWN);

        BigDecimal monthlyRate = rate.divide(BigDecimal.valueOf(1200), 5, RoundingMode.DOWN);

        BigDecimal totalInterest = BigDecimal.ZERO.setScale(2, RoundingMode.UNNECESSARY);
        int monthsRun = 0;

        for (int month = 1; month <= maxMonths && balance.compareTo(BigDecimal.ZERO) > 0; month++) {
            BigDecimal interest = balance.multiply(monthlyRate).setScale(2, RoundingMode.HALF_UP);

            if (month > 24) {
                interest = interest.multiply(new BigDecimal("0.75")).setScale(2, RoundingMode.DOWN);
            } else if (month > 12) {
                interest = interest.multiply(new BigDecimal("0.90")).setScale(2, RoundingMode.DOWN);
            }

            totalInterest = totalInterest.add(interest);
            balance = balance.add(interest).subtract(payment);
            monthsRun++;
        }

        BigDecimal balanceDue = balance.abs().setScale(2, RoundingMode.DOWN);

        return new ScheduleResult(totalInterest, balanceDue, monthsRun);
    }
}
