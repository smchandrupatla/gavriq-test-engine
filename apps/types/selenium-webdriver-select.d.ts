import type { WebElement } from 'selenium-webdriver';

declare module 'selenium-webdriver' {
  export class Select {
    constructor(element: WebElement);
    selectByValue(value: string): Promise<void>;
    selectByVisibleText(text: string | number): Promise<void>;
  }
}
