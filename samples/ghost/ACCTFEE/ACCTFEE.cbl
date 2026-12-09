      *> LegacyLift AI sample: monthly account maintenance fee.
      *> Input (stdin): average balance, transactions this month,
      *>                account age in months
      *> Output (stdout): maintenance fee, transaction fee, total fee
      *> Ghost Logic demo: this program also carries legacy code that
      *> no longer affects the result, planted on purpose: a retired fee
      *> paragraph nothing calls, fields nothing uses, and a branch
      *> behind a paper-statement switch that is never turned on.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. ACCTFEE.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-IN-BAL         PIC X(20).
       01 WS-IN-TXN         PIC X(20).
       01 WS-IN-AGE         PIC X(20).
       01 WS-BAL            PIC 9(9)V99.
       01 WS-TXN            PIC 9(5).
       01 WS-AGE            PIC 9(4).
       01 WS-MAINT-FEE      PIC 9(5)V99.
       01 WS-TXN-FEE        PIC 9(5)V99.
       01 WS-TOTAL          PIC 9(6)V99.
       01 WS-FREE-TXN       PIC 9(3)     VALUE 20.
       01 WS-OLD-RATE       PIC 9V9(4)   VALUE 0.0150.
       01 WS-Y2K-FLAG       PIC X        VALUE 'N'.
       01 WS-PAPER-STMT     PIC X        VALUE 'N'.
       01 WS-OUT            PIC Z(5)9.99.
       PROCEDURE DIVISION.
       MAIN-PARA.
           ACCEPT WS-IN-BAL
           ACCEPT WS-IN-TXN
           ACCEPT WS-IN-AGE
           COMPUTE WS-BAL = FUNCTION NUMVAL(WS-IN-BAL)
           COMPUTE WS-TXN = FUNCTION NUMVAL(WS-IN-TXN)
           COMPUTE WS-AGE = FUNCTION NUMVAL(WS-IN-AGE)
           PERFORM CALC-MAINT-FEE
           PERFORM CALC-TXN-FEE
           IF WS-PAPER-STMT = 'Y'
              ADD 2.50 TO WS-MAINT-FEE
           END-IF
           COMPUTE WS-TOTAL = WS-MAINT-FEE + WS-TXN-FEE
           MOVE WS-MAINT-FEE TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           MOVE WS-TXN-FEE TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           MOVE WS-TOTAL TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           STOP RUN.
       CALC-MAINT-FEE.
           EVALUATE TRUE
              WHEN WS-BAL >= 5000
                 MOVE 0 TO WS-MAINT-FEE
              WHEN WS-AGE < 6
                 MOVE 0 TO WS-MAINT-FEE
              WHEN OTHER
                 COMPUTE WS-MAINT-FEE ROUNDED = 12.00 - WS-BAL * 0.0015
           END-EVALUATE.
       CALC-TXN-FEE.
           IF WS-TXN > WS-FREE-TXN
              COMPUTE WS-TXN-FEE = (WS-TXN - WS-FREE-TXN) * 0.35
           ELSE
              MOVE 0 TO WS-TXN-FEE
           END-IF.
       OLD-FEE-CALC.
      *>   1998 fee schedule, replaced by CALC-MAINT-FEE.
           COMPUTE WS-MAINT-FEE ROUNDED = WS-BAL * WS-OLD-RATE
           PERFORM OLD-FEE-CAP.
       OLD-FEE-CAP.
           IF WS-MAINT-FEE > 25
              MOVE 25.00 TO WS-MAINT-FEE
           END-IF.
