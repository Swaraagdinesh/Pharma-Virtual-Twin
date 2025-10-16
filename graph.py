import numpy as np
import matplotlib.pyplot as plt
import tkinter as tk
from matplotlib.backends.backend_tkagg import FigureCanvasTkAgg
import time
import threading
 
# Constants
V_reactor = 1.0  # m³
A = 3  # m²
initial_temp_reactor = 25  # °C
simulation_running = False
current_temp = initial_temp_reactor
current_medium = 'steam'  # Default medium
 
# Solvent properties: density (kg/m³) and specific heat capacity (J/kg·K)
solvents = {
    'Water': {'rho': 1000, 'Cp': 4182},
    'Ethanol': {'rho': 789, 'Cp': 2440},
    'Methanol': {'rho': 792, 'Cp': 2525},
    'Isopropanol': {'rho': 786, 'Cp': 2550},
    'Acetone': {'rho': 784, 'Cp': 2150},
    'Acetonitrile': {'rho': 786, 'Cp': 2400},
    'DMSO': {'rho': 1100, 'Cp': 2260},
    'DMF': {'rho': 948, 'Cp': 2270},
    'Toluene': {'rho': 867, 'Cp': 1700},
    'Xylene': {'rho': 880, 'Cp': 1700},
    'Dichloromethane': {'rho': 1330, 'Cp': 1330},
    'Diethyl Ether': {'rho': 713, 'Cp': 1600},
    'THF': {'rho': 890, 'Cp': 1600},
    'NMP': {'rho': 1030, 'Cp': 2300}
}
 
current_solvent = 'Water'  # Default solvent
 
# Heat transfer medium temperatures and U values
mediums = {
    'steam': {'temp': 150, 'U': 1600},
    'hot water': {'temp': 80, 'U': 750},
    'cold water': {'temp': 15, 'U': 750},
    'chilled brine': {'temp': 0, 'U': 600}
}
 
# Update temperature function
def update_reactor_temp(medium, time_sec, initial_temp, solvent):
    solvent_properties = solvents[solvent]
    rho = solvent_properties['rho']
    Cp = solvent_properties['Cp']
    temp_medium = mediums[medium]['temp']
    U_value = mediums[medium]['U']
    mass_reactor = V_reactor * rho
 
    heat_transfer = U_value * A * (temp_medium - initial_temp) * time_sec
    delta_T = heat_transfer / (mass_reactor * Cp)
    return initial_temp + delta_T
 
def run_simulation():
    global current_temp, simulation_running
    times = []
    temps = []
    t = 0
 
    while simulation_running:
        current_temp = update_reactor_temp(current_medium, 1, current_temp, current_solvent)
        times.append(t)
        temps.append(current_temp)
        t += 1
 
        ax.clear()
        ax.plot(times, temps, color='blue')
        ax.set_xlabel('Time (seconds)')
        ax.set_ylabel('Temperature (°C)')
        ax.set_title(f'Temperature Over Time: {current_medium.capitalize()} in {current_solvent}')
        canvas.draw()
 
        time.sleep(1)
 
def start_simulation():
    global simulation_running
    if not simulation_running:
        simulation_running = True
        threading.Thread(target=run_simulation).start()
 
def stop_simulation():
    global simulation_running
    simulation_running = False
 
def reset_simulation():
    global current_temp, simulation_running
    simulation_running = False
    current_temp = initial_temp_reactor
    ax.clear()
    ax.set_xlabel('Time (seconds)')
    ax.set_ylabel('Temperature (°C)')
    canvas.draw()
 
def change_medium(medium):
    global current_medium
    current_medium = medium
 
# Tkinter setup
root = tk.Tk()
root.title("Reactor Temperature Simulation")
 
fig, ax = plt.subplots()
canvas = FigureCanvasTkAgg(fig, master=root)
canvas.get_tk_widget().pack()
 
control_frame = tk.Frame(root)
control_frame.pack()
 
start_button = tk.Button(control_frame, text="Start Simulation", command=start_simulation)
start_button.pack(side=tk.LEFT)
 
stop_button = tk.Button(control_frame, text="Stop Simulation", command=stop_simulation)
stop_button.pack(side=tk.LEFT)
 
reset_button = tk.Button(control_frame, text="Reset Simulation", command=reset_simulation)
reset_button.pack(side=tk.LEFT)
 
medium_frame = tk.Frame(root)
medium_frame.pack()
 
tk.Label(medium_frame, text="Select Medium:").pack(side=tk.LEFT)
 
for medium in mediums.keys():
    tk.Button(medium_frame, text=medium, command=lambda m=medium: change_medium(m)).pack(side=tk.LEFT)
 
solvent_dropdown = tk.StringVar()
solvent_dropdown.set(current_solvent)
solvent_menu = tk.OptionMenu(root, solvent_dropdown, *solvents.keys())
solvent_menu.pack()
 
def change_solvent(*args):
    global current_solvent
    current_solvent = solvent_dropdown.get()
 
solvent_dropdown.trace('w', change_solvent)
 
root.mainloop()