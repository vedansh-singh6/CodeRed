      *> LegacyLift AI sample: tiered interest calculation.
      *> Input (stdin, one value per line): balance, rate (0.035 = 3.5%)
      *> Output (stdout): interest, truncated to 2 decimals (no ROUNDED)
       IDENTIFICATION DIVISION.
       PROGRAM-ID. INTCALC.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-IN-BALANCE     PIC X(20).
       01 WS-IN-RATE        PIC X(20).
       01 WS-BALANCE        PIC 9(9)V99.
       01 WS-RATE           PIC 9V9(6).
       01 WS-INTEREST       PIC 9(9)V99.
       01 WS-OUT            PIC Z(8)9.99.
       PROCEDURE DIVISION.
           ACCEPT WS-IN-BALANCE
           ACCEPT WS-IN-RATE
           COMPUTE WS-BALANCE = FUNCTION NUMVAL(WS-IN-BALANCE)
           COMPUTE WS-RATE = FUNCTION NUMVAL(WS-IN-RATE)
           IF WS-BALANCE > 100000
              COMPUTE WS-INTEREST =
                 WS-BALANCE * WS-RATE * 1.05
           ELSE
              COMPUTE WS-INTEREST =
                 WS-BALANCE * WS-RATE
           END-IF
           MOVE WS-INTEREST TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           STOP RUN.
