      *> LegacyLift AI sample: tiered transaction fee with a cap.
      *> Input (stdin): amount
      *> Output (stdout): fee, ROUNDED to 2 decimals
       IDENTIFICATION DIVISION.
       PROGRAM-ID. FEECALC.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-IN-AMOUNT      PIC X(20).
       01 WS-AMOUNT         PIC 9(9)V99.
       01 WS-FEE            PIC 9(7)V99.
       01 WS-OUT            PIC Z(6)9.99.
       PROCEDURE DIVISION.
           ACCEPT WS-IN-AMOUNT
           COMPUTE WS-AMOUNT = FUNCTION NUMVAL(WS-IN-AMOUNT)
           EVALUATE TRUE
              WHEN WS-AMOUNT < 1000
                 MOVE 15.00 TO WS-FEE
              WHEN WS-AMOUNT < 50000
                 COMPUTE WS-FEE ROUNDED = WS-AMOUNT * 0.012
              WHEN OTHER
                 COMPUTE WS-FEE ROUNDED = WS-AMOUNT * 0.008
                 IF WS-FEE > 500
                    MOVE 500.00 TO WS-FEE
                 END-IF
           END-EVALUATE
           MOVE WS-FEE TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           STOP RUN.
