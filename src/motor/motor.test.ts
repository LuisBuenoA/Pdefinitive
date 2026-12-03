import { describe, expect, test } from 'vitest';
import { ErrorMotor, Motor, type CanalWorker, type Peticion, type Respuesta } from './motor';

/** Worker falso: guarda lo recibido y responde cuando el test lo pide. */
class WorkerFalso implements CanalWorker {
  recibidos: Peticion[] = [];
  terminado = false;
  onmessage: ((evento: MessageEvent<Respuesta>) => void) | null = null;
  onerror: ((evento: ErrorEvent) => void) | null = null;
  postMessage(mensaje: Peticion) {
    this.recibidos.push(mensaje);
  }
  terminate() {
    this.terminado = true;
  }
  responde(respuesta: Respuesta) {
    this.onmessage?.({ data: respuesta } as MessageEvent<Respuesta>);
  }
  peticiones() {
    return this.recibidos.filter((p) => p.tipo === 'peticion');
  }
}

function montaje() {
  const workers: WorkerFalso[] = [];
  const motor = new Motor(() => {
    const w = new WorkerFalso();
    workers.push(w);
    return w;
  });
  return { motor, workers };
}

const turno = () => new Promise((r) => setTimeout(r, 0));

async function codigoDe(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
  } catch (error) {
    if (error instanceof ErrorMotor) return error.codigo;
    throw error;
  }
  throw new Error('no rechazó');
}

describe('cliente del motor', () => {
  test('espera a que PDFium esté listo y empareja respuestas por número', async () => {
    const { motor, workers } = montaje();
    const tamanos = motor.tamanos(1);
    await turno();
    expect(workers[0].peticiones()).toHaveLength(0); // aún no está listo
    workers[0].responde({ tipo: 'listo' });
    await turno();
    const [p] = workers[0].peticiones();
    expect(p).toMatchObject({ op: 'tamanos', args: { id: 1 } });
    workers[0].responde({ tipo: 'ok', num: p.num, resultado: [{ ancho: 10, alto: 20 }] });
    expect(await tamanos).toEqual([{ ancho: 10, alto: 20 }]);
  });

  test('abortar una pintura la rechaza como cancelada y avisa al Worker', async () => {
    const { motor, workers } = montaje();
    workers[0].responde({ tipo: 'listo' });
    const control = new AbortController();
    const pintura = motor.pintar(1, 0, 1, control.signal);
    await turno();
    const [p] = workers[0].peticiones();
    control.abort();
    expect(await codigoDe(pintura)).toBe('cancelado');
    expect(workers[0].recibidos).toContainEqual({ tipo: 'cancelar', num: p.num });
    // La respuesta tardía se ignora sin romper nada.
    workers[0].responde({ tipo: 'ok', num: p.num, resultado: null });
    expect(await codigoDe(motor.pintar(1, 0, 1, control.signal))).toBe('cancelado');
  });

  test('los errores del Worker llegan con su código', async () => {
    const { motor, workers } = montaje();
    workers[0].responde({ tipo: 'listo' });
    const apertura = motor.abrir(new Uint8Array([1, 2, 3]));
    await turno();
    const [p] = workers[0].peticiones();
    workers[0].responde({ tipo: 'error', num: p.num, error: { codigo: 'formato', mensaje: 'x' } });
    expect(await codigoDe(apertura)).toBe('formato');
  });

  test('si el Worker muere, rechaza lo pendiente, avisa y arranca otro', async () => {
    const { motor, workers } = montaje();
    const caidas: string[] = [];
    motor.onCaida = (e) => caidas.push(e.codigo);
    workers[0].responde({ tipo: 'listo' });
    const pendiente = motor.tamanos(1);
    await turno();
    workers[0].responde({ tipo: 'caido', error: { codigo: 'motor_caido', mensaje: 'abort' } });
    expect(await codigoDe(pendiente)).toBe('motor_caido');
    expect(caidas).toEqual(['motor_caido']);
    expect(workers[0].terminado).toBe(true);
    expect(workers).toHaveLength(2);

    workers[1].responde({ tipo: 'listo' });
    const otra = motor.tamanos(2);
    await turno();
    const [p] = workers[1].peticiones();
    workers[1].responde({ tipo: 'ok', num: p.num, resultado: [] });
    expect(await otra).toEqual([]);
  });

  test('deja de reiniciar si el Worker nunca llega a estar listo', async () => {
    const { motor, workers } = montaje();
    for (let i = 0; i < 10 && i < workers.length; i++) {
      workers[i].responde({ tipo: 'caido', error: { codigo: 'motor_caido', mensaje: 'sin wasm' } });
    }
    expect(workers).toHaveLength(4); // el original y tres reinicios
    expect(await codigoDe(motor.tamanos(1))).toBe('motor_caido');
  });
});
