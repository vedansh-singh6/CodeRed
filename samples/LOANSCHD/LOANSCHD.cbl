      *> LegacyLift AI sample: monthly loan schedule with loyalty discount.
      *> Input (stdin): principal, annual rate (percent), monthly payment, months
      *> Output (stdout): total interest, balance due, months run
      *> Traps for a translator: the monthly rate is stored truncated to
      *> 5 decimals, interest is ROUNDED but the discount truncates, the
      *> loop stops early when the loan is paid off, and BALANCE-DUE is
      *> unsigned, so an overpayment prints without its minus sign.
       IDENTIFICATION DIVISION.
       PROGRAM-ID. LOANSCHD.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-IN-PRIN        PIC X(20).
       01 WS-IN-RATE        PIC X(20).
       01 WS-IN-PAY         PIC X(20).
       01 WS-IN-MONTHS      PIC X(20).
       01 WS-BAL            PIC S9(7)V99   COMP-3.
       01 WS-RATE           PIC 9(2)V99.
       01 WS-MRATE          PIC 9V9(5)     COMP-3.
       01 WS-PAY            PIC 9(7)V99.
       01 WS-MONTHS         PIC 9(3).
       01 WS-M              PIC 9(3).
       01 WS-INT            PIC S9(7)V99   COMP-3.
       01 WS-TOT-INT        PIC S9(7)V99   COMP-3.
       01 WS-RUN            PIC 9(3).
       01 WS-BAL-DUE        PIC 9(7)V99.
       01 WS-OUT            PIC Z(6)9.99.
       PROCEDURE DIVISION.
           ACCEPT WS-IN-PRIN
           ACCEPT WS-IN-RATE
           ACCEPT WS-IN-PAY
           ACCEPT WS-IN-MONTHS
           COMPUTE WS-BAL = FUNCTION NUMVAL(WS-IN-PRIN)
           COMPUTE WS-RATE = FUNCTION NUMVAL(WS-IN-RATE)
           COMPUTE WS-PAY = FUNCTION NUMVAL(WS-IN-PAY)
           COMPUTE WS-MONTHS = FUNCTION NUMVAL(WS-IN-MONTHS)
           COMPUTE WS-MRATE = WS-RATE / 1200
           MOVE 0 TO WS-TOT-INT
           MOVE 0 TO WS-RUN
           PERFORM VARYING WS-M FROM 1 BY 1
                   UNTIL WS-M > WS-MONTHS OR WS-BAL <= 0
              COMPUTE WS-INT ROUNDED = WS-BAL * WS-MRATE
              EVALUATE TRUE
                 WHEN WS-M > 24
                    COMPUTE WS-INT = WS-INT * 0.75
                 WHEN WS-M > 12
                    COMPUTE WS-INT = WS-INT * 0.90
              END-EVALUATE
              ADD WS-INT TO WS-TOT-INT
              COMPUTE WS-BAL = WS-BAL + WS-INT - WS-PAY
              ADD 1 TO WS-RUN
           END-PERFORM
           MOVE WS-TOT-INT TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           MOVE WS-BAL TO WS-BAL-DUE
           MOVE WS-BAL-DUE TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           DISPLAY WS-RUN
           STOP RUN.
