describe('Litabase design system workflow', () => {
  it('hydrates authored SVG icons across the shell', () => {
    cy.viewport(1280, 900);
    cy.visitAuthenticated();

    cy.get('.header-logo svg[data-icon="logo"]').should('be.visible');
    cy.get('#sidebar-toggle svg[data-icon="menu"]').should('be.visible');
    cy.get('#modal-close-btn svg[data-icon="close"]').should('exist');
    cy.get('#sidebar .nav-icon svg[data-icon]').should('have.length', 9);
    cy.get('[data-theme-toggle] svg[data-icon="moon"]').should('be.visible');
  });

  it('toggles, announces and persists the light/dark theme', () => {
    cy.viewport(1280, 900);
    cy.visitAuthenticated();

    const toggle = () => cy.get('[data-theme-toggle]');
    cy.document().its('documentElement.dataset.theme').should('eq', 'light');
    toggle().should('have.attr', 'aria-pressed', 'false')
      .and('have.attr', 'aria-label', 'Switch to dark theme');

    toggle().click();
    cy.document().its('documentElement.dataset.theme').should('eq', 'dark');
    cy.get('meta[name="theme-color"]').should('have.attr', 'content', '#0b0f17');
    toggle().find('svg[data-icon="sun"]').should('exist');
    cy.window().its('localStorage').invoke('getItem', 'litabase:theme').should('eq', 'dark');

    cy.reload();
    cy.get('#app').should('not.have.class', 'hidden');
    cy.document().its('documentElement.dataset.theme').should('eq', 'dark');
    toggle().should('have.attr', 'aria-pressed', 'true')
      .and('have.attr', 'aria-label', 'Switch to light theme');
  });

  it('renders accessible chart alternatives and filters dashboard tables', () => {
    cy.viewport(1280, 900);
    cy.visitAuthenticated();

    cy.get('button[aria-label="Open dashboard Revenue"]').click();
    cy.get('#dashboard-title').should('have.text', 'Revenue');

    const chartCard = () => cy.get('.widget-card--bar');
    chartCard().find('canvas').should('have.attr', 'role', 'img')
      .and('have.attr', 'aria-label')
      .and('include', 'Bar chart showing Revenue by Sales region with 3 data points');
    chartCard().find('details.chart-data-alternative summary')
      .should('have.text', 'View chart data for Revenue by region (3 rows)')
      .click();
    chartCard().find('details.chart-data-alternative tbody tr').should('have.length', 3);
    chartCard().find('details.chart-data-alternative').should('contain', 'North')
      .and('not.contain', 'internal');

    const tableCard = () => cy.get('.widget-card--table');
    tableCard().find('.table-row-count').should('have.text', 'Showing 1-4 of 4 rows');
    tableCard().find('.table-filter-input').type('North');
    tableCard().find('.table-row-count').should('have.text', 'Showing 1-2 of 2 rows');
    tableCard().find('tbody tr').should('have.length', 2)
      .and('contain', 'North');
  });

  it('shows authored SVG empty-state icons on list pages', () => {
    cy.viewport(1280, 900);
    cy.visitAuthenticated();

    cy.get('.nav-item[data-page="queries"]').click();
    cy.get('#queries-list .empty-icon svg[data-icon="query"]').should('be.visible');
    cy.get('#queries-list .empty-state p').should('have.text', 'No saved queries yet.');
  });

  it('keeps mobile navigation dialog behavior and focus return', () => {
    cy.viewport(390, 844);
    cy.visitAuthenticated();

    const toggle = () => cy.get('#sidebar-toggle');
    toggle().should('have.attr', 'aria-expanded', 'false');
    toggle().click();

    cy.get('#sidebar').should('have.attr', 'role', 'dialog')
      .and('have.attr', 'aria-modal', 'true');
    cy.get('#sidebar-close').should('be.focused');
    toggle().should('have.attr', 'aria-expanded', 'true');

    cy.get('#sidebar-close').type('{esc}');
    toggle().should('have.attr', 'aria-expanded', 'false').and('be.focused');
    cy.document().then(doc => {
      expect(doc.documentElement.scrollWidth).to.be.at.most(390);
    });
  });
});
