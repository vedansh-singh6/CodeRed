import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Scanner;

public class Main {

    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);

        if (!scanner.hasNextLine()) {
            return;
        }
        String balanceStr = scanner.nextLine().trim();

        if (!scanner.hasNextLine()) {
            return;
        }
        String rateStr = scanner.nextLine().trim();

        BigDecimal balance = new BigDecimal(balanceStr);
        BigDecimal rate = new BigDecimal(rateStr);

        BigDecimal interest = calculateInterest(balance, rate);

        System.out.println(interest.toPlainString());
    }

    /**
     * Calculates tiered interest based on account balance and rate.
     * Balances strictly over 100,000 receive a 5% bonus on the interest.
     * The result is truncated to two decimal places.
     */
    public static BigDecimal calculateInterest(BigDecimal balance, BigDecimal rate) {
        BigDecimal balancePic = balance.setScale(2, RoundingMode.DOWN);
        BigDecimal ratePic = rate.setScale(6, RoundingMode.DOWN);

        BigDecimal interest;
        if (balancePic.compareTo(new BigDecimal("100000")) > 0) {
            interest = balancePic.multiply(ratePic).multiply(new BigDecimal("1.05"));
        } else {
            interest = balancePic.multiply(ratePic);
        }

        return interest.setScale(2, RoundingMode.DOWN);
    }
}
