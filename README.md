# 🚁 Simulador 3D de Ingeniería de Drones (Proyecto STEAM)
### Análisis y Diseño de Software • Prototipo Interactivo en Tiempo Real

Simulador interactivo 3D de alto realismo para ensamblaje, diagnóstico y simulación aerodinámica de drones de competición, industriales, rescate y carga pesada. Desarrollado con **Next.js (React 19)**, **Babylon.js 9** y renderizado PBR fotométrico.

---

## 🚀 Cómo Ejecutar y Probar el Prototipo

Para correr y testear el simulador en tu computadora:

### 1. Clonar o descargar el repositorio
```bash
git clone https://github.com/2530605-maker/proyecto-STEAM.git
cd proyecto-STEAM
```
*(O descarga el archivo ZIP desde el botón verde `<> Code` > `Download ZIP` y descomprímelo).*

### 2. Instalar dependencias
```bash
npm install
```

### 3. Iniciar el servidor local
```bash
npm run dev
```

### 4. Abrir en el navegador
Visita en Google Chrome, Microsoft Edge o Firefox:
👉 **[http://localhost:3000](http://localhost:3000)**

---

## 🎮 Guía de Pruebas del Simulador

### 1. Mesa de Herramientas y Repuestos Mixtos
- A la izquierda del taller se encuentra la **Mesa de Herramientas** con una alfombrilla industrial ESD azul pizarra y señalización aeronáutica.
- Contiene **32 piezas mixtas** correspondientes a los 4 modelos de drones distribuidas en ranuras.
- El usuario debe identificar visualmente qué piezas pertenecen al chasis en montaje.

### 2. Ensamblaje Manual (Drag & Drop 3D)
- Haz **clic y arrastra** cualquier componente desde la mesa de herramientas hacia el área central del dron.
- **Detección de compatibilidad en vivo:**
  - Si la pieza es **compatible** con el chasis activo: el aro holográfico central y la pieza se iluminan en **verde esmeralda**. Al soltarla, se acopla en su lugar exacto con animación cinemática.
  - Si la pieza es **incompatible** (pertenece a otro modelo): el objetivo central se ilumina en **rojo**. Al soltarla, el sistema bloquea el montaje, despliega la ventana de error **`"no es posible colocar la pieza en su lugar"`** explicando la causa técnica, y la pieza regresa automáticamente a la mesa de herramientas.

### 3. Selector de Modelos de Drones (Panel Derecho)
Puedes alternar entre 4 prototipos modelados a escala real con físicas diferenciadas:
1. **DRL Racer4 Pro FPV** (Competición 220mm, fibra de carbono 3K twill, motores 2207, cámara RunCam).
2. **DJI Matrice 350 RTK** (Inspección y cartografía industrial, brazos de carbono de gran calibre, tren de aterrizaje reforzado).
3. **Zipline / Milvus VTOL** (Rescate y entrega médica de ala fija + despegue vertical híbrido).
4. **Titan Agras Coaxial Octocopter** (Fumigación y carga pesada con motores axiales superpuestos).

### 4. Controles y Modos de Vuelo
- **Controles de Cámara:**
  - Clic izquierdo + arrastrar: Órbita 360° fluida alrededor del taller.
  - Clic derecho + arrastrar (o dos dedos): Paneo lateral para desplazarse entre la mesa de herramientas y el chasis.
  - Rueda del ratón: Zoom analógico continuo.
  - Botones superiores de acceso rápido: `🎯 Dron Central`, `🔧 Mesa Herramientas`, `👁️ Vista Panorámica`.
- **Ficha Técnica y Diagnóstico:**
  - Clic en cualquier pieza para abrir su ficha técnica de ingeniería.
  - Botón **`🧪 Diagnóstico`**: Análisis de centro de gravedad, telemetría y balance de empuje.
  - Botón **`🚀 Probar Vuelo`**: Despegue autónomo con dinámica de sustentación y vectores aerodinámicos.

---

## 🛠️ Stack Tecnológico
- **Framework:** Next.js (App Router, Turbopack)
- **Motor 3D:** Babylon.js 9 & Babylon GUI
- **Físicas:** Cinemática de empuje vectorial, modelo de arrastre y sustentación
- **Lenguaje:** TypeScript / React
- **Estilos:** Tailwind CSS
