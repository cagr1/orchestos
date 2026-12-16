/** VER.3.1b — Settings › Health muestra qué navegador usa OrchestOS (o Install si falta). */
export default async function ver31bBrowserHealth({ page, api, step, visible, shot }) {
  const health = await api('/api/health')
  const browser = health.browser ?? health.data?.browser
  await step(
    '/api/health informa el navegador',
    !!browser && typeof browser.available === 'boolean',
    JSON.stringify(browser),
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page
    .getByRole('button', { name: /Health/, exact: false })
    .first()
    .click()
  const expected = browser?.available
    ? { chrome: 'Chrome', msedge: 'Edge', chromium: 'Chromium' }[browser.channel]
    : 'Install'
  await step(
    `fila Browser visible con ${expected}`,
    (await visible(page.getByText('Browser', { exact: true }).last())) &&
      (await visible(page.getByText(expected, { exact: true }).first())),
    expected,
  )
  await shot('health')
}
