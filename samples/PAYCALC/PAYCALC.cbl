      *> LegacyLift AI sample: weekly pay with overtime and tax band.
      *> Input (stdin): hours worked, hourly rate
      *> Output (stdout): gross pay, tax, net pay (one per line)
       IDENTIFICATION DIVISION.
       PROGRAM-ID. PAYCALC.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01 WS-IN-HOURS       PIC X(20).
       01 WS-IN-RATE        PIC X(20).
       01 WS-HOURS          PIC 9(3)V99.
       01 WS-RATE           PIC 9(5)V99.
       01 WS-OT-HOURS       PIC 9(3)V99.
       01 WS-GROSS          PIC 9(7)V99.
       01 WS-TAX            PIC 9(7)V99.
       01 WS-NET            PIC 9(7)V99.
       01 WS-OUT            PIC Z(6)9.99.
       PROCEDURE DIVISION.
           ACCEPT WS-IN-HOURS
           ACCEPT WS-IN-RATE
           COMPUTE WS-HOURS = FUNCTION NUMVAL(WS-IN-HOURS)
           COMPUTE WS-RATE = FUNCTION NUMVAL(WS-IN-RATE)
           IF WS-HOURS > 40
              COMPUTE WS-OT-HOURS = WS-HOURS - 40
              COMPUTE WS-GROSS =
                 40 * WS-RATE + WS-OT-HOURS * WS-RATE * 1.5
           ELSE
              COMPUTE WS-GROSS = WS-HOURS * WS-RATE
           END-IF
           IF WS-GROSS > 2000
              COMPUTE WS-TAX = (WS-GROSS - 2000) * 0.20 + 150
           ELSE
              IF WS-GROSS > 500
                 COMPUTE WS-TAX = (WS-GROSS - 500) * 0.10
              ELSE
                 MOVE 0 TO WS-TAX
              END-IF
           END-IF
           COMPUTE WS-NET = WS-GROSS - WS-TAX
           MOVE WS-GROSS TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           MOVE WS-TAX TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           MOVE WS-NET TO WS-OUT
           DISPLAY FUNCTION TRIM(WS-OUT)
           STOP RUN.
