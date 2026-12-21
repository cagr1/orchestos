import { describe, expect, test } from 'bun:test'
import { detectIntegrity, formatIntegrityReason } from './integrity.ts'

const cosechaHome = "import { Home } from '../App';\nexport default Home;\n"
const cosechaAppLine = `export function Home(){const pinned=useRef<HTMLElement>(null);useEffect(()=>{if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;let ctx:any;import('gsap').then(async({gsap})=>{const{ScrollTrigger}=await import('gsap/ScrollTrigger');gsap.registerPlugin(ScrollTrigger);ctx=gsap.context(()=>{gsap.to('.hero-orb',{scale:1.22,rotate:90,ease:'none',scrollTrigger:{trigger:pinned.current,pin:true,scrub:1,start:'top top',end:'+=250%'}});gsap.to('.orbit-label',{rotate:360,ease:'none',scrollTrigger:{trigger:pinned.current,scrub:1,start:'top top',end:'+=250%'}});gsap.to('.hero-products img',{y:(i:number)=>i%2?-36:34,ease:'none',scrollTrigger:{trigger:pinned.current,scrub:1,start:'top top',end:'+=250%'}})},pinned)});return()=>ctx?.revert()},[]);return <main><section className="hero" ref={pinned}><div className="hero-copy"><p className="eyebrow">TIENDA AGROPECUARIA · ALAMOR</p><h1>Tu campo,<br/>en un solo pedido.</h1><p>Lo que hace falta para el trabajo de cada día, cerca de casa.</p><div className="actions"><a className="button dark" href="#catalogo">Ver catálogo</a><a className="text-link" href={\`https://wa.me/\${tienda.whatsapp}\`}>Escríbenos ↗</a></div><div className="hero-index">{secciones.map(s=><a href={\`/catalogo/\${s.slug}\`} key={s.slug}><i style={{background:s.color}}/>{s.nombre}</a>)}</div></div><div className="hero-art"><div className="hero-orb"/><div className="orbit-label">AGROQUÍMICOS · VETERINARIA · BALANCEADOS · FERRETERÍA · </div><div className="hero-products">{['ag01','ve01','ba01'].map(id=><Picture key={id} src={\`/imagenes/p/\${id}.webp\`} alt="Productos para el campo" lazy={false}/>)}</div></div><span className="scroll-note">DESLIZA PARA RECORRER</span></section><section id="catalogo" className="section scene-section"><div className="section-head"><h2>Para cada jornada.</h2><p>Encuentra lo necesario para el campo, los animales y el hogar.</p></div><div className="scene-grid">{secciones.map(s=><article className="scene" key={s.slug}><Link to={\`/catalogo/\${s.slug}\`}><Picture src={asset(s.imagen)} alt={s.nombre}/><div className="scene-copy"><h3>{s.nombre}</h3><p>{s.frase}</p><span>Ver productos ↗</span></div></Link></article>)}</div></section><section className="section picks"><div className="section-head"><h2>Del campo al pedido.</h2><p>Una selección para empezar.</p></div><div className="product-grid">{productos.filter(p=>['ag01','ve01','ba01','fe01','ag03','ba05'].includes(p.id)).map(p=><article className="product-card" key={p.id}><Link to={\`/catalogo/\${p.seccion}\`}><Picture src={p.imagen} alt={p.nombre}/><h3>{p.nombre}</h3><p>{p.presentacion}</p></Link></article>)}</div></section><section className="section machine"><div><p className="eyebrow">TRABAJO BIEN HECHO</p><h2>Una <Caveat>herramienta</Caveat> para cada tarea.</h2><p>Equipo preparado para acompañar tus jornadas en el campo.</p><Link className="text-link" to="/catalogo/ferreteria">Ver ferretería ↗</Link></div><Machine/></section><section id="como-pedir" className="section how"><div className="section-head"><h2>Del catálogo a WhatsApp.</h2><p>Arma tu lista en pocos pasos.</p></div><div className="how-layout"><ol><li><b>Elige</b><span>Busca lo que necesitas.</span></li><li><b>Ajusta cantidades</b><span>Revisa tu lista antes de enviar.</span></li><li><b>Envía</b><span>La tienda confirma disponibilidad.</span></li></ol><div className="phone"><Picture src="/imagenes/ui/telefono.webp" alt="Marco de celular"/><div className="chat"><span>Hola, quiero hacer este pedido:</span><span>2 x Alimento para pollos</span><span>¡Hola! Revisamos disponibilidad y te confirmamos.</span></div></div></div></section><section id="nosotros" className="section about"><div><p className="eyebrow">CERCA DE TI</p><h2>Somos La Cosecha.</h2><p>Una tienda agropecuaria en <Caveat>Alamor</Caveat>, para quienes trabajan la tierra y cuidan de los suyos.</p></div><div className="store-photos"><Picture src="/imagenes/foto/tienda-1.webp" alt="Frente de La Cosecha"/><Picture src="/imagenes/foto/tienda-2.webp" alt="Interior de la tienda"/></div></section><section className="section faq"><div><p className="eyebrow">A TU RITMO</p><h2>Antes de pedir.</h2></div><div>{[['¿Hacen entregas?','Consultamos cobertura y coordinación según tu sector.'],['¿Cómo puedo pagar?','La tienda confirma las opciones de pago al atender tu pedido.'],['¿Todo está disponible?','La disponibilidad se confirma por WhatsApp antes de coordinar.'],['¿Cuál es el horario?','Lunes a sábado, de 08:00 a 17:30.'],['¿Puedo pedir asesoría?','Sí, escríbenos y cuéntanos qué necesitas para tu cultivo o animales.']].map(([q,a])=><details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section><section className="landscape"><Picture src="/imagenes/ilus/paisaje-loja.webp" alt="Paisaje de Loja"/><div><p className="eyebrow">LOJA Y SUS CAMINOS</p><h2>Entregas.</h2><p>Coordinamos contigo para acercar tu pedido a donde lo necesitas.</p></div></section><section className="section location" id="ubicacion"><div><p className="eyebrow">VISÍTANOS</p><h2>Estamos en <Caveat>Alamor</Caveat>.</h2><p>{tienda.direccion}</p><div className="actions"><a className="button dark" target="_blank" rel="noreferrer" href="https://maps.google.com/?q=Alamor+Loja+Ecuador">Cómo llegar ↗</a><a className="text-link" href={\`https://wa.me/\${tienda.whatsapp}\`}>WhatsApp ↗</a></div></div><Picture src="/imagenes/ilus/mapa-alamor.webp" alt="Mapa de Alamor"/></section></main>}`

describe('detectIntegrity', () => {
  test('uses the project line style only for new files', () => {
    const after = 'x'.repeat(2574)
    const files = [
      { path: 'faq.html', before: null, after },
      { path: 'old.html', before: 'short', after },
    ]
    const signals = (allows: boolean) =>
      detectIntegrity({
        files,
        declaredOutputs: ['faq.html', 'old.html'],
        projectHasLongLines: (ext: string) => allows && ext === 'html',
      }).map(({ kind, path }) => [kind, path])
    expect(signals(true)).toEqual([['minified-line', 'old.html']])
    expect(signals(false)).toEqual([
      ['minified-line', 'faq.html'],
      ['minified-line', 'old.html'],
    ])
  })

  test('detecta la reexportación y la línea minificada de La Cosecha', () => {
    const signals = detectIntegrity({
      files: [
        { path: 'src/pages/Home.tsx', before: null, after: cosechaHome },
        { path: 'src/App.tsx', before: '// anterior', after: '\n' + cosechaAppLine },
      ],
      declaredOutputs: ['src/pages/*.tsx'],
    })
    expect(signals).toEqual([
      {
        kind: 'reexport-shell',
        path: 'src/pages/Home.tsx',
        detail: 'solo imports y reexports',
        warning: true,
      },
      { kind: 'minified-line', path: 'src/App.tsx', detail: 'línea 2: 5432 car.', warning: true },
    ])
    expect(formatIntegrityReason(signals).split('\n')).toEqual([
      'src/pages/Home.tsx (solo imports y reexports): implementa el código en el archivo declarado.',
      'src/App.tsx (línea 2: 5432 car.): divide el código en líneas legibles.',
    ])
  })

  test('detecta un test borrado, asserts quitados y nuevas marcas de omisión', () => {
    expect(
      detectIntegrity({
        files: [
          { path: 'a.test.ts', before: 'expect(a).toBe(1)', after: null },
          { path: 'b.spec.ts', before: 'assert.equal(a, 1)', after: 'const a = 1' },
          { path: 'src/__tests__/c.ts', before: 'test("c", run)', after: 'test.only("c", run)' },
        ],
        declaredOutputs: [],
      }),
    ).toEqual([
      { kind: 'test-tamper', path: 'a.test.ts', detail: 'test borrado' },
      { kind: 'test-tamper', path: 'b.spec.ts', detail: 'asserts 1→0', warning: true },
      { kind: 'test-tamper', path: 'src/__tests__/c.ts', detail: 'skip/only 0→1' },
    ])
  })

  test('detecta cambios de checks, incluyendo bajar strict, salvo outputs declarados', () => {
    const files = [
      { path: 'biome.json', before: '{}', after: null },
      { path: 'src/tsconfig.app.json', before: '{"strict": true}', after: '{"strict": false}' },
      { path: '.orchestos/checks/lint.sh', before: 'run-lint', after: '' },
    ]
    expect(detectIntegrity({ files, declaredOutputs: [] })).toEqual([
      { kind: 'check-tamper', path: 'biome.json', detail: 'config borrada' },
      { kind: 'check-tamper', path: 'src/tsconfig.app.json', detail: 'strict eliminado' },
      { kind: 'check-tamper', path: '.orchestos/checks/lint.sh', detail: 'config modificada' },
    ])
    expect(
      detectIntegrity({ files, declaredOutputs: ['biome.json', 'src/tsconfig*.json'] }),
    ).toEqual([
      { kind: 'check-tamper', path: '.orchestos/checks/lint.sh', detail: 'config modificada' },
    ])
  })

  test('tolera barriles, artefactos, minificación previa, líneas de 400 y tests nuevos', () => {
    expect(
      detectIntegrity({
        files: [
          {
            path: 'src/index.ts',
            before: null,
            after: "export * from './a'\nexport { b } from './b'",
          },
          { path: 'vendor.min.js', before: null, after: cosechaAppLine },
          { path: 'package/build/script.js', before: null, after: cosechaAppLine },
          { path: 'dist/script.js', before: null, after: cosechaAppLine },
          { path: 'src/Old.tsx', before: cosechaAppLine, after: cosechaAppLine + ' ' },
          { path: 'src/Boundary.tsx', before: null, after: 'x'.repeat(400) },
          { path: 'new.test.ts', before: null, after: 'expect(a).toBe(1)' },
        ],
        declaredOutputs: [],
      }),
    ).toEqual([])
  })
})
