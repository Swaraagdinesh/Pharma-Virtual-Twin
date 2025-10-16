import time
import threading
import snap7
from snap7.server import Server
from snap7.util import get_bool, set_bool
from snap7.types import Areas

# --- CONFIG ---
DB_NUMBER = 1
NUM_BYTES = 4   # Must match your backend's numBytes
TCP_PORT = 102  # Default Siemens S7 port

# Global memory buffer (inputs + outputs area)
plc_memory = bytearray(NUM_BYTES)

# Start Snap7 Server
server = Server()
server.register_area(snap7.types.srvAreaPE, 0, plc_memory)  # Inputs
server.register_area(snap7.types.srvAreaPA, 0, plc_memory)  # Outputs

server.start(tcpport=TCP_PORT)
print(f"🟢 Virtual PLC started at 127.0.0.1:{TCP_PORT} with {NUM_BYTES} bytes of I/O")

# --- Simulation Logic ---
def simulation_loop():
    toggle = False
    while True:
        # Example: simulate Valve Confirm signals when valve commands are ON
        # Q0.0 (SoInOc) → I0.3 (ChBrSuCf) after delay
        if get_bool(plc_memory, 0, 0):   # Output bit 0
            set_bool(plc_memory, 0, 3, True)   # Input bit 3 = confirm
        else:
            set_bool(plc_memory, 0, 3, False)

        # Example: toggle an input periodically
        toggle = not toggle
        set_bool(plc_memory, 0, 2, toggle)   # I0.2 = ON/OFF

        time.sleep(1)  # update every second

# Run simulation in background thread
thread = threading.Thread(target=simulation_loop, daemon=True)
thread.start()

try:
    while True:
        time.sleep(1)
except KeyboardInterrupt:
    print("🛑 Stopping Virtual PLC...")
    server.stop()
