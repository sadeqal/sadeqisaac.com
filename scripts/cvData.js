// Bilingual CV content — single source for the PDF export.
// Inline markup allowed: <strong>/<b> (bold) and <i>/<em> (italic).
window.CV_DATA = {
    en: {
        docTitle: "CV_Sadeq_Isaac_English",
        lang: "en-US",
        name: "Sadeq Isaac, PhD",
        role: "Senior Aerospace & Robotics Engineer",
        status: "Full Working Rights in Spain / EU Permanent Resident",
        keywords: "UAV, flight dynamics, flight control, autopilot, VTOL, PX4, ArduPilot, robotics, aerospace",
        labels: { contact: "Contact", skills: "Skills", languages: "Languages", summary: "Summary", experience: "Experience", education: "Education" },
        contact: [
            { icon: "web", label: "sadeqisaac.com", href: "https://sadeqisaac.com" },
            { icon: "email", label: "sadeqalisaac@gmail.com", href: "mailto:sadeqalisaac@gmail.com" },
            { icon: "linkedin", label: "linkedin.com/in/sadeqisaac", href: "https://www.linkedin.com/in/sadeqisaac/" },
            { icon: "scholar", label: "Google Scholar", href: "https://scholar.google.com/citations?user=FClYx9AAAAAJ&hl=en" },
            { icon: "orcid", label: "ORCID: 0000-0001-8773-7184", href: "https://orcid.org/0000-0001-8773-7184" },
            { icon: "github", label: "github.com/sadeqal", href: "https://github.com/sadeqal" },
            { icon: "uni", label: "Portal Científico UPM", href: "https://portalcientifico.upm.es/es/ipublic/researcher/335374" }
        ],
        skills: [
            { title: "UAV & Flight Systems", text: "Flight Dynamics & Control Systems, Autopilot Development (PX4 · ArduPilot · Piccolo · Micropilot · UAV Navigation), VTOL Platforms, Fixed-Wing UAVs, Multirotor UAVs, Autonomous Navigation, Mission Planning, Flight Testing & Validation" },
            { title: "Embedded & Avionics", text: "CAN / UAVCAN, Ethernet, UART / SPI / I2C, RS-232 / RS-422 / RS-485, STM32, NXP Processors, Sensor Integration, Payload Integration" },
            { title: "Programming", text: "C#, C++, MATLAB, Python, Bash, JavaScript / HTML / CSS" },
            { title: "Modeling & Simulation", text: "MATLAB, Simulink, Simscape, Control Design, State Estimation, Algorithm Development" },
            { title: "Software & Tools", text: "Qt Framework, Visual Studio, ROS1 / ROS2, Git, LaTeX, IAR / Simplicity Studio, SolidWorks" }
        ],
        languages: [
            { name: "English", note: "Full Professional Proficiency" },
            { name: "Spanish", note: "Full Professional Proficiency" }
        ],
        summary: "PhD Robotics Engineer with <strong>10+ years of experience</strong> in <strong>UAVs, Flight Dynamics, and Autonomous Systems</strong>. Technical lead in the development of <strong>military VTOL and fixed-wing UAV platforms</strong>, specializing in <strong>autopilot engineering, flight-control systems, avionics integration, autonomous navigation, and GCS software development</strong>. Proven track record delivering complex aerospace systems from concept and simulation to flight validation and operational deployment.",
        experience: [
            {
                dates: "2022 — Present",
                company: "Indra Sistemas, Madrid, Spain",
                companyNote: "Formerly Wake Engineering",
                role: "eVTOL & Propulsive VTOL Systems",
                groups: [
                    { sub: null, bullets: [
                        "Lead Engineer of Flight Dynamics & Control for PEM and LINCE eVTOL programs.",
                        "Designed autonomous navigation architecture for GNSS-denied operations.",
                        "Modified PX4/ArduPilot flight-control firmware and core control loops.",
                        "Designed and tuned flight-control algorithms for multi-rotor and VTOL platforms.",
                        "Led flight-test campaigns, controller tuning, and aircraft validation.",
                        "Developed intelligent mission-planning and autonomous inspection software.",
                        "Designed real-time telemetry and flight-data acquisition systems.",
                        "Integrated external CAN avionics through custom autopilot firmware.",
                        "Developed C# plugins for Visionair GCS in collaboration with UAV Navigation.",
                        "Engineered multi-channel communications with PTUs, gimbals, EO/IR payloads, Air-to-Ground systems, and switching antennas.",
                        "Designed Ground Control Station hardware/software architecture from concept through system integration.",
                        "Developed image acquisition and streaming tools for Basler, FLIR, Epsilon and custom camera payloads.",
                        "Developed software extensions for Silvus and Wavenet tactical radio networks.",
                        "Designed firmware and monitoring software for industrial CAN-based electronic modules.",
                        "Developed real-time 3D Primary Flight Displays (PFD) and avionics status interfaces.",
                        "Developed software for real-time control of industrial ECUs and Engine Management Systems (EMS)."
                    ]},
                    { sub: "Fixed-Wing Systems", bullets: [
                        "Integrated and configured UAV Navigation VECTOR-600 autopilot for military fixed-wing UAVs.",
                        "Designed resilient Serial/Ethernet avionics networks integrating radios, payloads, antennas, GCS and airborne systems.",
                        "Technical Lead for EUREKA maritime UAV project involving ship tracking and EO/IR gimbal integration.",
                        "Developed advanced Visionair plugins in collaboration with UAV Navigation."
                    ]}
                ]
            },
            {
                dates: "2023 — 2024",
                company: "Ahyres S.L., Madrid, Spain",
                role: "GCS SW for Inspection Missions (Part-time)",
                groups: [{ sub: null, bullets: [
                    "Designed a single-UAV GCS SW for online & offline server missions.",
                    "Designed a Qt compact portrait SW to hasten the control of UAV.",
                    "Integrated 2D/3D maps for better terrain monitoring.",
                    "Developed an automated payload view, including HUD, instruments, and video to speed up the mission.",
                    "Integrated online/offline modes to download flight plans automatically from any servers."
                ]}]
            },
            {
                dates: "2020 — 2022",
                company: "Drone-Hopper S.L., Madrid, Spain",
                role: "Wild Hopper: Heavy-Duty UAV for Firefighting with Flap Control",
                groups: [
                    { sub: null, bullets: [
                        "Designed and developed the Wild Hopper prototype, a heavy-duty UAV for day and night firefighting operations.",
                        "Engineered a robust UAV capable of operating in challenging firefighting conditions.",
                        "Collaborated with team to optimize day/night operational efficiency.",
                        "Published in Heliyon (2022) and International Journal of Online and Biomedical Engineering (2021).",
                        "Mathematically modeled and designed a heavy hybrid-electric quadcopter controlled by flaps.",
                        "Designed innovative flap-based control system.",
                        "Conducted aerodynamics analysis for hybrid-electric propulsion."
                    ]},
                    { sub: "Modern GCS for Swarm Missions", bullets: [
                        "Designed a fast multi-UAV path planning GCS SW for optimal area coverage in aerial sensing applications.",
                        "Adapted algorithms for efficient multi-UAV coordination.",
                        "Developed a Qt-based friendly UI for remote sensing operations.",
                        "Developed ROS commands via SSH to handle multi-UAV operations simultaneously."
                    ]}
                ]
            },
            {
                dates: "2019 — 2020",
                company: "CVAR, UPM, Madrid, Spain",
                role: "Aerostack Autopilot for Quadcopter",
                groups: [{ sub: null, bullets: [
                    "Developed control and guidance systems for an autonomous quadcopter platform, based on the Aerostack library.",
                    "Developed control algorithms to stabilize vertical and attitude loops.",
                    "Integrated and developed indoor positioning using stereo cameras.",
                    "Integrated an onboard NVIDIA Jetson Nano to handle online image processing.",
                    "Tested flights on various dynamic platforms at CVAR, UPM."
                ]}]
            },
            {
                dates: "2012 — 2018",
                company: "PROMAK, PARS & Academic Research Labs",
                role: "Aerospace & UAV Systems Engineer",
                groups: [{ sub: null, bullets: [
                    "<strong>GCS & Autopilot Software:</strong> Programmed advanced Ground Control Stations for cartographic UAVs and integrated Piccolo Cloud Cap systems with custom virtual autopilot COMBoxes.",
                    "<strong>Flight Control & Simulation:</strong> Engineered MATLAB Simscape dynamic models for multirotors; compared sliding/adaptive control loops and developed Airbus747 flight dynamics simulations.",
                    "<strong>Computer Vision & Systems Integration:</strong> Deployed real-time image processing pipelines using OpenCV and integrated complex software environments over ROS.",
                    "<strong>Aerodynamic & Structural Design:</strong> Developed Monte Carlo Circular Error Probability (CEP) flight calculators, analyzed wing structures via Abaqus, and executed conceptual commercial aircraft modeling."
                ]}],
                skillsLine: "GCS Development / Control Algorithms / MATLAB & Simulink / Image Processing / ROS / Structural Analysis"
            }
        ],
        education: [
            {
                dates: "2019 — 2024",
                degree: "PhD in Automation & Robotics Engineering",
                org: "CAR, Polytechnic University of Madrid (UPM), Spain",
                lines: [
                    "Specialized in Flight Dynamics, Advanced Control Systems, and Autonomous Robotics Algorithms.",
                    "Thesis: <i>Control a Multi-Ducted Fan UAV Using Thrust Vectoring</i>",
                    "Grade: <b>Sobresaliente (Excellent / Highest Honors)</b>"
                ]
            },
            {
                dates: "2016 — 2019",
                degree: "MS in Aerospace Engineering",
                org: "Amir Kabir University of Technology (Polytechnic)",
                lines: [
                    "Thesis Focus: Real-Time Software Simulation & Flight Control Implementation for Autonomous Multi-Rotor Precision Landing Systems.",
                    "Grade: <b>GPA 3.6 / 4.0</b>"
                ]
            },
            {
                dates: "2011 — 2015",
                degree: "BS in Aerospace Engineering",
                org: "Khajeh Nasir University of Technology",
                lines: [
                    "Thesis Focus: Control and Guidance of an Autonomous Quadrotor Landing Phase on a Moving Platform",
                    "Grade: <b>GPA 3.5 / 4.0</b>"
                ]
            }
        ]
    },

    es: {
        docTitle: "CV_Sadeq_Isaac_Espanol",
        lang: "es-ES",
        name: "Sadeq Isaac, Dr.",
        role: "Ingeniero Senior en Aeroespacial y Robótica",
        status: "Permiso de Trabajo Completo en España / Residente Permanente UE",
        keywords: "UAV, dinámica de vuelo, control de vuelo, autopiloto, VTOL, PX4, ArduPilot, robótica, aeroespacial",
        labels: { contact: "Contacto", skills: "Habilidades", languages: "Idiomas", summary: "Perfil Profesional", experience: "Experiencia Profesional", education: "Formación Académica" },
        contact: [
            { icon: "web", label: "sadeqisaac.com", href: "https://sadeqisaac.com" },
            { icon: "email", label: "sadeqalisaac@gmail.com", href: "mailto:sadeqalisaac@gmail.com" },
            { icon: "linkedin", label: "linkedin.com/in/sadeqisaac", href: "https://www.linkedin.com/in/sadeqisaac/" },
            { icon: "scholar", label: "Google Scholar", href: "https://scholar.google.com/citations?user=FClYx9AAAAAJ&hl=en" },
            { icon: "orcid", label: "ORCID: 0000-0001-8773-7184", href: "https://orcid.org/0000-0001-8773-7184" },
            { icon: "github", label: "github.com/sadeqal", href: "https://github.com/sadeqal" },
            { icon: "uni", label: "Portal Científico UPM", href: "https://portalcientifico.upm.es/es/ipublic/researcher/335374" }
        ],
        skills: [
            { title: "UAV y Sistemas de Vuelo", text: "Dinámica de Vuelo y Sistemas de Control, Desarrollo de Autopilotos (PX4 · ArduPilot · Piccolo · Micropilot · UAV Navigation), Plataformas VTOL, UAV de Ala Fija, UAV Multirotor, Navegación Autónoma, Planificación de Misiones, Pruebas de Vuelo y Validación" },
            { title: "Electrónica Embebida y Aviónica", text: "CAN / UAVCAN, Ethernet, UART / SPI / I2C, RS-232 / RS-422 / RS-485, STM32, Procesadores NXP, Integración de Sensores, Integración de Cargas Útiles" },
            { title: "Programación", text: "C#, C++, MATLAB, Python, Bash, JavaScript / HTML / CSS" },
            { title: "Modelado y Simulación", text: "MATLAB, Simulink, Simscape, Diseño de Control, Estimación de Estado, Desarrollo de Algoritmos" },
            { title: "Software y Herramientas", text: "Qt Framework, Visual Studio, ROS1 / ROS2, Git, LaTeX, IAR / Simplicity Studio, SolidWorks" }
        ],
        languages: [
            { name: "Inglés", note: "Dominio Profesional Completo" },
            { name: "Español", note: "Dominio Profesional Completo" }
        ],
        summary: "Doctor Ingeniero en Robótica con <strong>más de 10 años de experiencia</strong> en <strong>UAV, Dinámica de Vuelo y Sistemas Autónomos</strong>. Líder técnico en el desarrollo de <strong>plataformas UAV militares VTOL y de ala fija</strong>, especializado en <strong>ingeniería de autopilotos, sistemas de control de vuelo, integración de aviónica, navegación autónoma y desarrollo de software GCS</strong>. Historial probado entregando sistemas aeroespaciales complejos, desde el concepto y la simulación hasta la validación en vuelo y el despliegue operativo.",
        experience: [
            {
                dates: "2022 — Actualidad",
                company: "Indra Sistemas, Madrid, España",
                companyNote: "Anteriormente Wake Engineering",
                role: "Sistemas eVTOL y VTOL Propulsivo",
                groups: [
                    { sub: null, bullets: [
                        "Ingeniero Líder de Dinámica de Vuelo y Control para los programas eVTOL PEM y LINCE.",
                        "Diseñó la arquitectura de navegación autónoma para operaciones sin GNSS.",
                        "Modificó el firmware de control de vuelo PX4/ArduPilot y los bucles de control principales.",
                        "Diseñó y ajustó algoritmos de control de vuelo para plataformas multirotor y VTOL.",
                        "Lideró campañas de pruebas de vuelo, ajuste de controladores y validación de aeronaves.",
                        "Desarrolló software inteligente de planificación de misiones e inspección autónoma.",
                        "Diseñó sistemas de telemetría en tiempo real y adquisición de datos de vuelo.",
                        "Integró aviónica CAN externa mediante firmware de autopiloto personalizado.",
                        "Desarrolló plugins en C# para el GCS Visionair en colaboración con UAV Navigation.",
                        "Diseñó comunicaciones multicanal con PTU, gimbals, cargas EO/IR, sistemas aire-tierra y conmutación de antenas.",
                        "Diseñó la arquitectura hardware/software de la Estación de Control Terrestre (GCS), desde el concepto hasta la integración del sistema.",
                        "Desarrolló herramientas de adquisición y transmisión de imágenes para cámaras Basler, FLIR, Epsilon y cargas personalizadas.",
                        "Desarrolló extensiones de software para redes de radio táctica Silvus y Wavenet.",
                        "Diseñó firmware y software de monitorización para módulos electrónicos industriales basados en CAN.",
                        "Desarrolló pantallas de vuelo primarias (PFD) 3D en tiempo real e interfaces de estado de aviónica.",
                        "Desarrolló software para el control en tiempo real de ECU industriales y sistemas de gestión del motor (EMS)."
                    ]},
                    { sub: "Sistemas de Ala Fija", bullets: [
                        "Integró y configuró el autopiloto VECTOR-600 de UAV Navigation para UAV militares de ala fija.",
                        "Diseñó redes de aviónica Serial/Ethernet resilientes, integrando radios, cargas útiles, antenas, GCS y sistemas embarcados.",
                        "Líder técnico del proyecto UAV marítimo EUREKA, incluyendo seguimiento de buques e integración de gimbal EO/IR.",
                        "Desarrolló plugins avanzados de Visionair en colaboración con UAV Navigation."
                    ]}
                ]
            },
            {
                dates: "2023 — 2024",
                company: "Ahyres S.L., Madrid, España",
                role: "Software GCS para Misiones de Inspección (Tiempo parcial)",
                groups: [{ sub: null, bullets: [
                    "Diseñó un software GCS para un único UAV, compatible con misiones en servidor online y offline.",
                    "Diseñó una aplicación compacta en formato vertical con Qt para agilizar el control del UAV.",
                    "Integró mapas 2D/3D para un mejor monitoreo del terreno.",
                    "Desarrolló una vista automatizada de carga útil, incluyendo HUD, instrumentos y vídeo, para agilizar la misión.",
                    "Integró modos online/offline para descargar planes de vuelo automáticamente desde cualquier servidor."
                ]}]
            },
            {
                dates: "2020 — 2022",
                company: "Drone-Hopper S.L., Madrid, España",
                role: "Wild Hopper: UAV de Alta Capacidad para Extinción de Incendios Controlado por Flaps",
                groups: [
                    { sub: null, bullets: [
                        "Diseñó y desarrolló el prototipo Wild Hopper, un UAV de alta capacidad para operaciones de extinción de incendios diurnas y nocturnas.",
                        "Diseñó un UAV robusto capaz de operar en condiciones exigentes de extinción de incendios.",
                        "Colaboró con el equipo para optimizar la eficiencia operativa diurna y nocturna.",
                        "Publicado en Heliyon (2022) y en el International Journal of Online and Biomedical Engineering (2021).",
                        "Modeló matemáticamente y diseñó un cuadricóptero híbrido-eléctrico pesado controlado mediante flaps.",
                        "Diseñó un innovador sistema de control basado en flaps.",
                        "Realizó análisis aerodinámico para propulsión híbrido-eléctrica."
                    ]},
                    { sub: "GCS Moderno para Misiones de Enjambre", bullets: [
                        "Diseñó un software GCS de planificación de rutas rápido para múltiples UAV, optimizando la cobertura de área en aplicaciones de sensado aéreo.",
                        "Adaptó algoritmos para una coordinación eficiente entre múltiples UAV.",
                        "Desarrolló una interfaz amigable basada en Qt para operaciones de sensado remoto.",
                        "Desarrolló comandos ROS vía SSH para gestionar operaciones simultáneas con múltiples UAV."
                    ]}
                ]
            },
            {
                dates: "2019 — 2020",
                company: "CVAR, UPM, Madrid, España",
                role: "Autopiloto Aerostack para Cuadricóptero",
                groups: [{ sub: null, bullets: [
                    "Desarrolló sistemas de control y guiado para una plataforma de cuadricóptero autónomo, basada en la librería Aerostack.",
                    "Desarrolló algoritmos de control para estabilizar los bucles de altitud y actitud.",
                    "Integró y desarrolló posicionamiento en interiores mediante cámaras estéreo.",
                    "Integró un NVIDIA Jetson Nano embarcado para el procesamiento de imágenes en línea.",
                    "Realizó pruebas de vuelo en diversas plataformas dinámicas en el CVAR, UPM."
                ]}]
            },
            {
                dates: "2012 — 2018",
                company: "PROMAK, PARS y Laboratorios de Investigación Académica",
                role: "Ingeniero de Sistemas Aeroespaciales y UAV",
                groups: [{ sub: null, bullets: [
                    "<strong>Software GCS y Autopiloto:</strong> Programó Estaciones de Control Terrestre avanzadas para UAV cartográficos e integró sistemas Piccolo Cloud Cap con COMBoxes de autopiloto virtual personalizados.",
                    "<strong>Control de Vuelo y Simulación:</strong> Desarrolló modelos dinámicos en MATLAB Simscape para multirotores; comparó bucles de control por modos deslizantes/adaptativos y desarrolló simulaciones de dinámica de vuelo del Airbus747.",
                    "<strong>Visión por Computador e Integración de Sistemas:</strong> Implementó pipelines de procesamiento de imágenes en tiempo real usando OpenCV e integró entornos de software complejos sobre ROS.",
                    "<strong>Diseño Aerodinámico y Estructural:</strong> Desarrolló calculadoras de Probabilidad de Error Circular (CEP) mediante Monte Carlo, analizó estructuras alares con Abaqus y realizó modelado conceptual de aeronaves comerciales."
                ]}],
                skillsLine: "Desarrollo GCS / Algoritmos de Control / MATLAB y Simulink / Procesamiento de Imágenes / ROS / Análisis Estructural"
            }
        ],
        education: [
            {
                dates: "2019 — 2024",
                degree: "Doctorado en Ingeniería de Automática y Robótica",
                org: "CAR, Universidad Politécnica de Madrid (UPM), España",
                lines: [
                    "Especializado en Dinámica de Vuelo, Sistemas de Control Avanzado y Algoritmos de Robótica Autónoma.",
                    "Tesis: <i>Control de un UAV Multi-Ducted Fan Mediante Vectorización de Empuje</i>",
                    "Calificación: <b>Sobresaliente Cum Laude</b>"
                ]
            },
            {
                dates: "2016 — 2019",
                degree: "Máster en Ingeniería Aeroespacial",
                org: "Amir Kabir University of Technology (Politécnica)",
                lines: [
                    "Enfoque de tesis: Simulación de software en tiempo real e implementación de control de vuelo para sistemas de aterrizaje de precisión autónomo en multirotores.",
                    "Calificación: <b>Nota media 3.6 / 4.0</b>"
                ]
            },
            {
                dates: "2011 — 2015",
                degree: "Grado en Ingeniería Aeroespacial",
                org: "Khajeh Nasir University of Technology",
                lines: [
                    "Enfoque de tesis: Control y guiado de la fase de aterrizaje de un cuadricóptero autónomo en una plataforma móvil.",
                    "Calificación: <b>Nota media 3.5 / 4.0</b>"
                ]
            }
        ]
    }
};
