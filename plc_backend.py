#!/usr/bin/env python3
import asyncio
import websockets
import json
import snap7
import time
from snap7.util import get_bool, set_bool # MODIFIED: Added set_bool
from snap7 import Area

class PLCWebSocketServer:
    def __init__(self):
        self.clients = set()
        self.monitoring_clients = set()  # Tracks clients that have sent 'start'
        self.plc_client = None
        self.monitoring_task = None      # Holds the running asyncio task for monitoring
        self.current_config = None       # Stores the config of the current session

    async def register(self, websocket):
        self.clients.add(websocket)
        print(f"Client connected. Total clients: {len(self.clients)}")
        # This log corresponds to the 'onopen' event on the frontend
        print("[STATUS LOG] Frontend status: Server connected. Ready to start.")

    async def unregister(self, websocket):
        self.clients.discard(websocket)
        # Ensure a disconnected client is gracefully removed from the monitoring pool
        await self.handle_stop_request(websocket, is_disconnect=True)
        print(f"Client disconnected. Total clients: {len(self.clients)}")
        # This log corresponds to the 'onclose' event on the frontend
        print("[STATUS LOG] Frontend status: Server disconnected. Restart backend.")

    async def handle_start_request(self, websocket, config):
        """Handles a client's request to start monitoring (subscribe)."""
        print("[STATUS LOG] Received 'start' request. Frontend status: Starting monitoring...")
        # If a session is already running, ensure the new client's config matches
        if self.monitoring_task and not self.monitoring_task.done():
            if self.current_config != config:
                error_msg = 'A monitoring session is already active with a different configuration.'
                print(f"[STATUS LOG] Error sent to client: {error_msg}")
                await websocket.send(json.dumps({'type': 'error', 'message': error_msg}))
                return

        self.monitoring_clients.add(websocket)
        print(f"Client {websocket.remote_address} subscribed. Active subscribers: {len(self.monitoring_clients)}")

        # If the monitoring task isn't running, this is the first subscriber, so start it.
        if self.monitoring_task is None or self.monitoring_task.done():
            print("First subscriber. Starting PLC connection...")
            self.current_config = config
            self.monitoring_task = asyncio.create_task(self.monitor_loop(config))
        else:
            # If already running, just confirm the connection to the new subscriber
            print("Monitoring already active. Adding client to broadcast list.")
            status_message = 'Joined existing monitoring stream.'
            print(f"[STATUS LOG] Status sent to client: {status_message}")
            await websocket.send(json.dumps({'type': 'connection_status', 'connected': True, 'message': status_message}))

    async def handle_stop_request(self, websocket, is_disconnect=False):
        """Handles a client's request to stop (unsubscribe) or a disconnection event."""
        if websocket in self.monitoring_clients:
            if not is_disconnect:
                print("[STATUS LOG] Received 'stop' request. Frontend status: Stopping monitoring...")
            self.monitoring_clients.discard(websocket)
            
            if not is_disconnect:
                print(f"Client {websocket.remote_address} unsubscribed. Active subscribers: {len(self.monitoring_clients)}")
           
            # If this was the last active subscriber, stop the entire process.
            if not self.monitoring_clients and self.monitoring_task:
                print("Last subscriber has left. Stopping PLC connection...")
                self.monitoring_task.cancel()
                self.monitoring_task = None
                self.current_config = None
                if self.plc_client and self.plc_client.get_connected():
                    self.plc_client.disconnect()
                    print("🔌 Disconnected from PLC")
                
                status_message = 'Monitoring has stopped as all subscribers have left.'
                print(f"[STATUS LOG] Status sent to all clients: {status_message}")
                # Notify any remaining non-subscribed clients that the stream is down
                await self.broadcast(json.dumps({'type': 'connection_status', 'connected': False, 'message': status_message}), self.clients)

    async def monitor_loop(self, config):
        """The main loop that connects to the PLC and reads data."""
        try:
            print(f"🔄 Attempting to connect to PLC at {config['ip']}:{config['rack']}.{config['slot']}")
            self.plc_client = snap7.client.Client()
            self.plc_client.connect(config['ip'], config['rack'], config['slot'])

            if not self.plc_client.get_connected():
                raise ConnectionError(f"Failed to connect to PLC at {config['ip']}")

            print(f"✅ Connected to PLC at {config['ip']}")
            print("[STATUS LOG] Status sent to all clients: PLC Connection Successful.")
            await self.broadcast(json.dumps({'type': 'connection_status', 'connected': True}), self.clients)

            num_bytes = config['numBytes']
            update_interval = config['updateInterval']

            while True:
                # Read I/O data
                input_data = self.plc_client.read_area(Area.PE, 0, 0, num_bytes)
                output_data = self.plc_client.read_area(Area.PA, 0, 0, num_bytes)

                inputs = [get_bool(input_data, byte_idx, bit) for byte_idx in range(num_bytes) for bit in range(8)]
                outputs = [get_bool(output_data, byte_idx, bit) for byte_idx in range(num_bytes) for bit in range(8)]

                # --- MODIFICATION START ---
                # Create a map of important tags to their states for easier frontend use.
                output_states_map = {
                    'VeOc': outputs[16] if len(outputs) > 16 else False
                }

                # Add the new states map to the payload
                data_message = json.dumps({
                    'type': 'plc_data',
                    'payload': {
                        'timestamp': int(time.time() * 1000),
                        'inputs': inputs,
                        'outputs': outputs,
                        'states': output_states_map  # NEW: Send the explicit state map
                    }
                })
                # --- MODIFICATION END ---
                
                await self.broadcast(data_message, self.monitoring_clients)
               
                await asyncio.sleep(update_interval)

        except asyncio.CancelledError:
            print("Monitoring loop cancelled.")
        except Exception as e:
            print(f"❌ PLC connection/read error: {e}")
            await self.broadcast_error(str(e))
        finally:
            if self.plc_client and self.plc_client.get_connected():
                self.plc_client.disconnect()
            print("Monitor loop finished.")

    # --- NEW METHOD: write_plc_output ---
    async def write_plc_output(self, output_index, value):
        """Writes a boolean value to a specific PLC output bit."""
        if not self.plc_client or not self.plc_client.get_connected():
            print(f"⚠️ Cannot write output {output_index} (Q{output_index // 8}.{output_index % 8}): PLC not connected.")
            return False

        try:
            byte_offset = output_index // 8
            bit_offset = output_index % 8

            # Read the entire byte where the bit resides
            read_result = self.plc_client.read_area(Area.PA, 0, byte_offset, 1)
            
            # Convert to a mutable bytearray
            byte_array = bytearray(read_result)

            # Set the specific bit in the bytearray
            set_bool(byte_array, 0, bit_offset, value)

            # Write the modified byte back to the PLC
            self.plc_client.write_area(Area.PA, 0, byte_offset, byte_array)
            print(f"✅ Successfully wrote Q{byte_offset}.{bit_offset} to {value}")
            return True

        except Exception as e:
            print(f"❌ Error writing to PLC output {output_index} (Q{byte_offset}.{bit_offset}): {e}")
            return False
    # --- END NEW METHOD ---

    async def test_connection(self, config, websocket):
        print(f"[STATUS LOG] Received 'test' request for {config.get('ip')}. Frontend status: Testing connection...")
        try:
            print(f"🔍 Testing PLC connection to {config['ip']}:{config['rack']}.{config['slot']}")
            test_client = snap7.client.Client()
            test_client.connect(config['ip'], config['rack'], config['slot'])
           
            if test_client.get_connected():
                test_client.read_area(Area.PE, 0, 0, 1)
                test_client.disconnect()
                print("[STATUS LOG] Status sent to client: Test successful! Ready to start monitoring.")
                await websocket.send(json.dumps({'type': 'connection_status', 'connected': True}))
            else:
                error_message = 'Connection failed'
                print(f"[STATUS LOG] Status sent to client: Connection Failed: {error_message}")
                await websocket.send(json.dumps({'type': 'connection_status', 'connected': False, 'error': error_message}))
        except Exception as e:
            print(f"[STATUS LOG] Status sent to client: Connection Failed: {e}")
            await websocket.send(json.dumps({'type': 'connection_status', 'connected': False, 'error': str(e)}))

    async def broadcast(self, message, recipients):
        """Sends a message to a specific set of recipients."""
        if recipients:
            await asyncio.gather(*[client.send(message) for client in recipients.copy()], return_exceptions=True)

    async def broadcast_error(self, error):
        """Sends an error message to all connected clients."""
        await self.broadcast(json.dumps({'type': 'error', 'message': error}), self.clients)

    async def handle_message(self, websocket, message):
        try:
            data = json.loads(message)
            action = data.get('action')

            if action == 'start':
                await self.handle_start_request(websocket, data.get('config', {}))
            elif action == 'stop':
                await self.handle_stop_request(websocket)
            elif action == 'test_connection':
                await self.test_connection(data.get('config', {}), websocket)
            elif action == 'write_output': # NEW: Handle write commands from frontend
                output_index = data.get('output_index')
                value = data.get('value')
                if output_index is not None and isinstance(value, bool):
                    # Use asyncio.create_task to run the write without blocking the message handler
                    asyncio.create_task(self.write_plc_output(output_index, value))
                else:
                    print(f"⚠️ Invalid 'write_output' message: {data}")
                    await websocket.send(json.dumps({'type': 'error', 'message': "Invalid 'write_output' command: missing output_index or value (must be boolean)"}))

        except Exception as e:
            print(f"Error handling message: {e}")
            await websocket.send(json.dumps({'type': 'error', 'message': str(e)}))

    async def handler(self, websocket):
        await self.register(websocket)
        try:
            async for message in websocket:
                await self.handle_message(websocket, message)
        finally:
            await self.unregister(websocket)

async def main():
    server = PLCWebSocketServer()
    host = "0.0.0.0"
    port = 8765
    print(f"🚀 Starting PLC WebSocket server on {host}:{port}")
   
    async with websockets.serve(server.handler, host, port):
        await asyncio.Future()  # Run forever

if __name__ == "__main__":
    asyncio.run(main())