import { installMockedApi } from './apiMock.js';

Cypress.Commands.add('visitAuthenticated', () => {
  installMockedApi();
  cy.visit('/', {
    onBeforeLoad(win) {
      win.localStorage.setItem('litabase_token', 'cypress-test');
      win.localStorage.setItem('litabase:theme', 'light');
    },
  });
  cy.get('#app').should('not.have.class', 'hidden');
});
