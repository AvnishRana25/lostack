import { expect, test as base, type Page } from '@playwright/test'

/** A page arrives before its scripts, and until React has taken it over, a click on a button does nothing. People click again. A test doesn't. */
const buttonsWork = (page: Page) =>
  page.waitForFunction(() => [...document.querySelectorAll('button')].every((button) => Object.keys(button).some((name) => name.startsWith('__reactProps'))))

export const test = base.extend({
  page: async ({ page }, use) => {
    const open = page.goto.bind(page)
    page.goto = async (...where) => {
      const response = await open(...where)
      await buttonsWork(page)
      return response
    }
    await use(page)
  },
})
export { expect }
