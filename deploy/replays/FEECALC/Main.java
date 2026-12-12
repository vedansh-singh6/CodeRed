import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        while (scanner.hasNextLine()) {
            String line = scanner.nextLine().trim();
            if (line.isEmpty()) {
                continue;
            }
            BigDecimal amount = new BigDecimal(line);
            BigDecimal fee = calculateFee(amount);
            System.out.println(fee.toPlainString());
            break;
        }
    }

    public static BigDecimal calculateFee(BigDecimal amount) {
        if (amount.scale() > 2) {
            amount = amount.setScale(2, RoundingMode.DOWN);
        }

        BigDecimal thousand = new BigDecimal("1000");
        BigDecimal fiftyThousand = new BigDecimal("50000");
        BigDecimal fee;

        if (amount.compareTo(thousand) < 0) {
            fee = new BigDecimal("15.00");
        } else if (amount.compareTo(fiftyThousand) < 0) {
            fee = amount.multiply(new BigDecimal("0.012")).setScale(2, RoundingMode.HALF_UP);
        } else {
            fee = amount.multiply(new BigDecimal("0.008")).setScale(2, RoundingMode.HALF_UP);
            if (fee.compareTo(new BigDecimal("500")) > 0) {
                fee = new BigDecimal("500.00");
            }
        }

        return fee.setScale(2, RoundingMode.HALF_UP);
    }
}
