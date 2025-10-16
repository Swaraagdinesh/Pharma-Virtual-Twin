document.addEventListener("DOMContentLoaded", () => {
    // PLC script
    const WEBSOCKET_URL = "ws://localhost:8765";
    const twinContainer = document.getElementById("digital-twin-container");
    const btnStart = document.getElementById("btn-start");
    const btnStop = document.getElementById("btn-stop");
    const btnTest = document.getElementById("btn-test");
    const pressureValueElement = document.getElementById("pressure-pt-value");
    const tempValueElement = document.getElementById("temp-tt-value");
    const capacityValueElement = document.getElementById("capacity-value");

    const levelReadout = document.getElementById("level-readout");
    const pressureReadout = document.getElementById("pressure-readout");
    const capacityReadout = document.getElementById("capacity-readout");

    const modeToggle = document.getElementById('mode-toggle-switch');
    const modeIndicatorText = document.getElementById('mode-indicator-text');
    const controlButtons = document.querySelectorAll('.reactor-btn');

    // --- CHART VARIABLES ---
    let reactorChart;
    const chartData = {
        labels: [],
        datasets: [
            {
                label: 'Level (L)',
                data: [],
                borderColor: '#3498db',
                backgroundColor: 'rgba(52, 152, 219, 0.1)',
                borderWidth: 2,
                fill: true,
                tension: 0.4
            },
            {
                label: 'Temp (°C)',
                data: [],
                borderColor: '#e67e22',
                backgroundColor: 'rgba(230, 126, 34, 0.1)',
                borderWidth: 2,
                fill: true,
                tension: 0.4
            },
            {
                label: 'Pressure (bar)',
                data: [],
                borderColor: '#9b59b6',
                backgroundColor: 'rgba(155, 89, 182, 0.1)',
                borderWidth: 2,
                fill: true,
                tension: 0.4
            }
        ]
    };
    const MAX_CHART_POINTS = 30;
    // --- END CHART VARIABLES ---

    let websocket;
    let isMonitoring = false;
    let isManualMode = true; // By default, it's in manual mode

    // SIMULATION STATE
    let simulationInterval = null;
    let currentLevel = 3.0;
    let currentTemp = 25.0;
    const MAX_LEVEL = 35;
    const AMBIENT_TEMP = 25.0;
    const MAX_TEMP = 95.0;
    const MIN_TEMP = 10.0;

    const MAX_ALLOWED_LEVEL = 32.0;
    const MAX_ALLOWED_PRESSURE = 2.25;
    const MAX_ALLOWED_CAPACITY = 90;

    const OUTPUT_TAG_MAP = {
        0: 'SoInOc', 1: 'StInOc', 2: 'HoWaSuOc', 3: 'DrOc', 4: 'ChBrSu', 5: 'CoWaPuRe',
        6: 'StOuOc', 7: 'HoWaOuOc', 8: 'CoWaSuOc', 9: 'CoWaOuOc', 16: 'VeOc', 17: 'ChBrRe',
        19: 'CoAi', 20: 'ChBrPuRe'
    };
    
    const MANUAL_BTN_TO_OUTPUT_INDEX = {
        'solvent_inlet': 0,
        'steam_inlet': 1,
        'hot_water_inlet': 2,
        'drain': 3,
        'chilled_brine_supply': 4,
        'steam_outlet': 6,
        'hot_water_outlet': 7,
        'cold_water_supply': 8,
        'cold_water_return': 9,
        'vent': 16,
        'chilled_brine_return': 17,
        'chilled_brine_purge_return': 20
    };

    const outputStates = {};
    Object.keys(OUTPUT_TAG_MAP).forEach(index => {
        outputStates[parseInt(index, 10)] = false;
    });

    function getPlcConfig() {
        return {
            ip: "192.168.0.10",
            rack: 0,
            slot: 1,
            numBytes: 4,
            updateInterval: 1.0
        };
    }

    function connect() {
        if (websocket && websocket.readyState === WebSocket.OPEN) return;
        websocket = new WebSocket(WEBSOCKET_URL);
        websocket.onopen = () => { };
        websocket.onmessage = (event) => {
            const data = JSON.parse(event.data);
            switch (data.type) {
                case 'plc_data':
                    isMonitoring = true;
                    // In Live mode, the digital twin is updated by PLC data
                    if (!isManualMode) { 
                        updateDigitalTwin(data.payload.outputs);
                        // IMPORTANT: For live mode, we also need to update the button active states
                        // to reflect what the PLC is telling us.
                        controlButtons.forEach(button => {
                            const btnId = button.dataset.btnId;
                            const outputIndex = MANUAL_BTN_TO_OUTPUT_INDEX[btnId];
                            if (outputIndex !== undefined && outputStates[outputIndex] !== undefined) {
                                // Update local outputStates based on PLC data
                                outputStates[outputIndex] = data.payload.outputs[outputIndex];
                                button.classList.toggle('active', outputStates[outputIndex]);
                            }
                        });
                        updateAllVisualsFromState(); // Refresh visual twin for valves/rects
                    }
                    break;
                case 'connection_status':
                    console.log(`Connection Status: ${JSON.stringify(data)}`);
                    break;
                case 'error':
                    console.error(`🚨 Error from server: ${data['message']}`);
                    break;
            }
        };
        websocket.onclose = () => {
            isMonitoring = false;
            twinContainer.innerHTML = '';
            if (simulationInterval) {
                clearInterval(simulationInterval);
                simulationInterval = null;
            }
            console.log("WebSocket connection closed.");
        };
        websocket.onerror = (error) => {
            isMonitoring = false;
            console.error("WebSocket error:", error);
        };
    }

    function updateValveAndPipe(knobId, pipeId, isOn) {
        const knob = document.getElementById(knobId);
        const pipeLiquid = document.getElementById(pipeId);
        if (knob && pipeLiquid) {
            const handle = knob.querySelector('.knob-handle-copy');
            if (isOn) {
                knob.style.transform = 'rotate(450deg)';
                if (handle) handle.style.backgroundColor = 'green';
                pipeLiquid.style.animationPlayState = 'running';
                pipeLiquid.classList.remove('pipe-liquid-hidden');
            } else {
                knob.style.transform = 'rotate(270deg)';
                if (handle) handle.style.backgroundColor = 'red';
                pipeLiquid.style.animationPlayState = 'paused';
                pipeLiquid.classList.add('pipe-liquid-hidden');
            }
        }
    }

    function updateAllVisualsFromState() {
        Object.keys(OUTPUT_TAG_MAP).forEach(indexStr => {
            const index = parseInt(indexStr, 10);
            const isOn = outputStates[index];

            const light = document.getElementById(`output-light-${index}`);
            if (light) {
                if (isOn) light.classList.add("on"); else light.classList.remove("on");
            }

            switch(index) {
                case 0: updateValveAndPipe('knob-copy-7', 'pipe-liquid-L1', isOn);
                    const rect3 = document.getElementById('rect-3');
                    if (rect3) { rect3.classList.toggle('on', isOn); }
                    break;
                case 1: updateValveAndPipe('knob-copy-6', 'pipe-liquid-L3', isOn);
                    const rect2 = document.getElementById('rect-2');
                    if (rect2) { rect2.classList.toggle('on', isOn); }
                    break;                
                case 2: updateValveAndPipe('knob-copy-5', 'pipe-liquid-L2', isOn);
                    const rect12 = document.getElementById('rect-12');
                    if (rect12) { rect12.classList.toggle('on', isOn); }
                    break;
                case 3: updateValveAndPipe('knob-copy', 'pipe-liquid-R4', isOn);
                    const rect10 = document.getElementById('rect-10');
                    if (rect10) { rect10.classList.toggle('on', isOn); }
                    break;
                case 4: updateValveAndPipe('knob-copy-9', 'pipe-liquid-L5', isOn);
                    const rect4 = document.getElementById('rect-4');
                    if (rect4) { rect4.classList.toggle('on', isOn); }
                    break;
                case 6: updateValveAndPipe('knob-copy-1', 'pipe-liquid-R3', isOn);
                    const rect9 = document.getElementById('rect-9');
                    if (rect9) { rect9.classList.toggle('on', isOn); }
                    break;
                case 7: updateValveAndPipe('knob-copy-8', 'pipe-liquid-R5', isOn); 
                    const rect11 = document.getElementById('rect-11');
                    if (rect11) { rect11.classList.toggle('on', isOn); }
                    break;
                case 8: updateValveAndPipe('knob-copy-11', 'pipe-liquid-L6', isOn);
                    const rect5 = document.getElementById('rect-5');
                    if (rect5) { rect5.classList.toggle('on', isOn); }
                    break;
                case 9: updateValveAndPipe('knob-copy-10', 'pipe-liquid-R6', isOn);
                    const rect8 = document.getElementById('rect-8');
                    if (rect8) { rect8.classList.toggle('on', isOn); }
                    break;
                case 16: // This is VeOc
                    updateValveAndPipe('knob-copy-3', 'pipe-liquid-R1', isOn);
                    const rect1 = document.getElementById('rect-1');
                    if (rect1) { rect1.classList.toggle('on', isOn); }
                    break;
                case 17: updateValveAndPipe('knob-copy-2', 'pipe-liquid-R2', isOn);
                    const rect7 = document.getElementById('rect-7');
                    if (rect7) { rect7.classList.toggle('on', isOn); }
                    break;
                case 20: updateValveAndPipe('knob-copy-4', 'pipe-liquid-L4', isOn);
                    const rect6 = document.getElementById('rect-6');
                    if (rect6) { rect6.classList.toggle('on', isOn); }
                    break;
            }
        });
    }

    function updateDigitalTwin(outputs) {
        Object.keys(OUTPUT_TAG_MAP).forEach(indexStr => {
            const index = parseInt(indexStr, 10);
            let indicator = document.getElementById(`output-indicator-${index}`);
            if (!indicator) {
                const tagName = OUTPUT_TAG_MAP[index];
                indicator = document.createElement("div");
                indicator.className = "output-indicator";
                indicator.id = `output-indicator-${index}`;
                indicator.innerHTML = `<div class="output-light" id="output-light-${index}"></div><div class="output-label">${tagName} (Q${Math.floor(index/8)}.${index%8})</div>`;
                twinContainer.appendChild(indicator);
            }
            // Only update local outputStates from PLC data if not in manual mode
            // or if the PLC is actively sending data that should override manual control (e.g., safety interlocks)
            // For now, we'll let manual mode have precedence unless explicitly overridden by the 'if (!isManualMode)' block above.
            // This line is primarily for the digital twin indicator lights.
            outputStates[index] = outputs[index]; 
        });
        // The `updateAllVisualsFromState()` call is now handled inside the onmessage for live mode.
        // For manual mode, it's called after each button click.
    }


    function updatePressureDisplay() {
        const baseLevel = 3.0;
        const maxLevel = 32.0;
        const basePressure = 1.00;
        const maxPressure = 2.50;

        if (maxLevel === baseLevel) {
            pressureValueElement.innerHTML = `${basePressure.toFixed(2)}<span class="unit">bar</span>`;
            return basePressure;
        }
        const pressurePerLiter = (maxPressure - basePressure) / (maxLevel - baseLevel);
        const levelForCalc = Math.max(baseLevel, currentLevel);
        let currentPressure = basePressure + (levelForCalc - baseLevel) * pressurePerLiter;
        currentPressure = Math.min(currentPressure, maxPressure);
        pressureValueElement.innerHTML = `${currentPressure.toFixed(2)}<span class="unit">bar</span>`;
        
        if (currentPressure > MAX_ALLOWED_PRESSURE) {
            pressureReadout.classList.add('alarm');
        } else {
            pressureReadout.classList.remove('alarm');
        }
        return currentPressure;
    }

    function runSimulationTick() {
        const levelValueElement = document.getElementById('level-lt-value');
        
        // Logic always reads from the central `outputStates` object
        let isDraining = outputStates[3] || outputStates[16];
        let isFilling = outputStates[0];
        let isHeating = outputStates[1] || outputStates[2];
        let isCooling = outputStates[4] || outputStates[8];

        if (isDraining) {
            currentLevel = Math.max(3, currentLevel - 1.0);
        } else if (isFilling) {
            if (currentLevel < 32) {
                currentLevel = Math.min(32, currentLevel + 0.5);
            }
        }
        levelValueElement.innerHTML = `${currentLevel.toFixed(1)}<span class="unit">L</span>`;
        
        if (currentLevel > MAX_ALLOWED_LEVEL) {
            levelReadout.classList.add('alarm');
        } else {
            levelReadout.classList.remove('alarm');
        }

        const capacityPercent = (currentLevel / MAX_LEVEL) * 100;
        capacityValueElement.innerHTML = `${capacityPercent.toFixed(0)}<span class="unit">%</span>`;
        
        if (capacityPercent > MAX_ALLOWED_CAPACITY) {
            capacityReadout.classList.add('alarm');
        } else {
            capacityReadout.classList.remove('alarm');
        }

        if (isHeating) {
            currentTemp = Math.min(MAX_TEMP, currentTemp + 1.5);
        } else if (isCooling) {
            currentTemp = Math.max(MIN_TEMP, currentTemp - 2.0);
        } else {
            if (Math.abs(currentTemp - AMBIENT_TEMP) > 0.1) {
                currentTemp += (AMBIENT_TEMP - currentTemp) * 0.1;
            } else {
                currentTemp = AMBIENT_TEMP;
            }
        }
        tempValueElement.innerHTML = `${currentTemp.toFixed(1)}<span class="unit">°c</span>`;
        
        updateReactorVisualization();
        const currentPressure = updatePressureDisplay();

        if (reactorChart) {
            const now = new Date().toLocaleTimeString();
            
            chartData.labels.push(now);
            chartData.datasets[0].data.push(parseFloat(currentLevel.toFixed(1)));
            chartData.datasets[1].data.push(parseFloat(currentTemp.toFixed(1)));
            chartData.datasets[2].data.push(parseFloat(currentPressure.toFixed(2)));

            if (chartData.labels.length > MAX_CHART_POINTS) {
                chartData.labels.shift();
                chartData.datasets.forEach(dataset => {
                    dataset.data.shift();
                });
            }
            
            reactorChart.update();
        }
    }

    btnStart.onclick = () => {
        websocket.send(JSON.stringify({ action: 'start', config: getPlcConfig() }));
        isMonitoring = true;
        
        chartData.labels = [];
        chartData.datasets.forEach(dataset => { dataset.data = []; });
        if (reactorChart) { reactorChart.update(); }

        currentLevel = 3.0;
        currentTemp = 25.0;
        runSimulationTick();
    };

    btnStop.onclick = () => {
        websocket.send(JSON.stringify({ action: 'stop' }));
        isMonitoring = false;
        // When monitoring stops, reset local states and visual twin
        Object.keys(outputStates).forEach(index => { outputStates[index] = false; });
        controlButtons.forEach(btn => btn.classList.remove('active'));
        updateAllVisualsFromState();
    };

    btnTest.onclick = () => {
        websocket.send(JSON.stringify({ action: 'test_connection', config: getPlcConfig() }));
    };
    
    function initializeChart() {
        const ctx = document.getElementById('reactor-chart').getContext('2d');
        reactorChart = new Chart(ctx, {
            type: 'line',
            data: chartData,
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 200 },
                scales: {
                    x: { ticks: { color: '#dfe6e9' }, grid: { color: 'rgba(223, 230, 233, 0.1)' } },
                    y: { ticks: { color: '#dfe6e9' }, grid: { color: 'rgba(223, 230, 233, 0.2)' }, beginAtZero: true }
                },
                plugins: { legend: { labels: { color: '#dfe6e9', font: { size: 14 } } } }, // FIX: Added missing comma here
                interaction: { intersect: false, mode: 'index' },
            }
        });
    }
    
    const agitatorSlider = document.getElementById('agitator-speed-slider');
    const agitatorValue = document.getElementById('agitator-speed-value');
    const stirrerBlade = document.querySelector('.stirrer-blade');

    agitatorSlider.addEventListener('input', (event) => {
        const speed = event.target.value;
        agitatorValue.textContent = `${speed}%`;
        if (speed === '0') {
            stirrerBlade.style.animationPlayState = 'paused';
        } else {
            stirrerBlade.style.animationPlayState = 'running';
            const duration = 2 - (speed / 100) * 1.8;
            stirrerBlade.style.animationDuration = `${duration}s`;
        }
    });

    const reactorLiquid = document.getElementById('reactor-liquid-level');
    let levelChangeTimeout;

    function updateReactorVisualization() {
        const percentage = (currentLevel / MAX_LEVEL) * 100;
        reactorLiquid.style.height = `${percentage}%`;
        
        const isMoving = Object.values(outputStates).some(state => state);

        if (isMoving) {
            reactorLiquid.classList.add('is-moving');
            clearTimeout(levelChangeTimeout);
            levelChangeTimeout = setTimeout(() => {
                reactorLiquid.classList.remove('is-moving');
            }, 1200);
        }
    }

    // Set initial text for the mode indicator
    if (modeIndicatorText) {
        modeIndicatorText.textContent = isManualMode ? 'M' : 'L';
    }

    modeToggle.addEventListener('change', () => {
        isManualMode = !modeToggle.checked;
        
        // Update the text in the toggle switch
        if (modeIndicatorText) {
            modeIndicatorText.textContent = isManualMode ? 'M' : 'L';
        }

        // When switching modes, reset the visual state of the manual buttons
        // This ensures a clean slate, whether moving to manual or live.
        Object.keys(outputStates).forEach(index => { outputStates[index] = false; });
        controlButtons.forEach(btn => btn.classList.remove('active'));
        updateAllVisualsFromState();
    });

    controlButtons.forEach(button => {
        const btnId = button.dataset.btnId;
        button.addEventListener('click', () => {
            const outputIndex = MANUAL_BTN_TO_OUTPUT_INDEX[btnId];
            if (outputIndex !== undefined) {
                // Toggle the state locally immediately for quick UI response
                outputStates[outputIndex] = !outputStates[outputIndex];
                button.classList.toggle('active', outputStates[outputIndex]);
                updateAllVisualsFromState(); // Update all visuals based on local state

                // --- NEW: Send the write command to the backend via WebSocket ---
                if (websocket && websocket.readyState === WebSocket.OPEN) {
                    const writeMessage = {
                        action: 'write_output',
                        output_index: outputIndex,
                        value: outputStates[outputIndex] // Send the new state
                    };
                    websocket.send(JSON.stringify(writeMessage));
                    console.log(`Sent write command for output ${outputIndex} to ${outputStates[outputIndex]}`);
                } else {
                    console.warn("WebSocket not connected. Cannot send write command to PLC.");
                }
                // --- END NEW ---
            }
        });
    });
    
    // Initialize the app
    connect();
    initializeChart();
    
    const initialSpeed = agitatorSlider.value;
    agitatorValue.textContent = `${initialSpeed}%`;
    stirrerBlade.style.animationPlayState = 'running';
    stirrerBlade.style.animationDuration = `${2 - (initialSpeed / 100) * 1.8}s`;

    if (simulationInterval) clearInterval(simulationInterval);
    simulationInterval = setInterval(runSimulationTick, 1000);
});