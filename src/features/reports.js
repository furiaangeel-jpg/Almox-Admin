const {
  renderReports,
  updateBadgesAndAlerts,
} = (() => {
  function renderReports() {
    const pendingCount = db.withdrawals.filter(w => w.status !== 'done').length;
    const loanMovementCount = db.loansOut.length + db.loansIn.length;
    const totalItemsCount = [...db.withdrawals, ...db.loansOut, ...db.loansIn]
      .reduce((acc, record) => acc + (record.items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0), 0);

    document.getElementById('statTotal').textContent = db.withdrawals.length;
    const pendingValue = document.getElementById('statPending');
    pendingValue.textContent = pendingCount;
    pendingValue.parentElement.classList.toggle('warn', pendingCount > 0);

    // Empréstimos são movimentações concluídas; não sinalizar como pendência/alerta.
    document.getElementById('statLoansOpen').textContent = loanMovementCount;
    document.getElementById('statItems').textContent = totalItemsCount;

    const bySector = new Map();
    db.withdrawals.forEach(withdrawal => {
      bySector.set(withdrawal.sector, (bySector.get(withdrawal.sector) || 0) + 1);
    });
    const entries = [...bySector].sort((a, b) => b[1] - a[1]);
    const maxVal = entries[0]?.[1] || 1;
    document.getElementById('sectorBars').innerHTML = entries.length
      ? entries.map(([sector, count]) => `
        <div class="bar-row">
          <div class="bar-head"><span>${escapeHtml(sector)}</span><b>${count}</b></div>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.round((count / maxVal) * 100)}%"></div></div>
        </div>
      `).join('')
      : '<p class="muted">Sem dados de retiradas por setor ainda.</p>';

    const lastCopy = readBackupReceipt();
    document.getElementById('shiftSummary').innerHTML = `
      <dl class="shift-rows">
        <div><dt>Retiradas pendentes no sistema</dt><dd>${pendingCount}</dd></div>
        <div><dt>Movimentações de empréstimo</dt><dd>${loanMovementCount}</dd></div>
        <div><dt>Última gravação em bkps</dt><dd>${lastCopy ? escapeHtml(new Date(lastCopy).toLocaleString('pt-BR')) : 'Sem cópia confirmada'}</dd></div>
        <div><dt>Último download JSON registrado</dt><dd>${escapeHtml(db.lastBackupAt || 'Nenhum')}</dd></div>
        <div><dt>Operador ativo</dt><dd>${escapeHtml(db.activeOperator || 'Não selecionado')}</dd></div>
      </dl>
    `;
  }

  function readBackupReceipt() {
    try {
      const receipt = localStorage.getItem(BACKUP_RECEIPT_KEY);
      return Number.isFinite(Date.parse(receipt)) ? receipt : null;
    } catch {
      return null;
    }
  }

  function updateBadgesAndAlerts() {
    const pendingCount = db.withdrawals.filter(withdrawal => withdrawal.status !== 'done').length;
    const pendingBadge = document.getElementById('pendingBadge');
    if (pendingBadge) {
      pendingBadge.textContent = pendingCount + ' pendentes';
      pendingBadge.hidden = pendingCount === 0;
    }

    const alertEl = document.getElementById('backupAlert');
    const totalRegs = db.withdrawals.length + db.loansOut.length + db.loansIn.length;
    if (!db.lastBackupAt && !readBackupReceipt() && totalRegs >= 5) {
      document.getElementById('backupAlertText').textContent = `Você já possui ${totalRegs} registros salvos e ainda não realizou backup.`;
      alertEl.classList.remove('hidden');
    } else {
      alertEl.classList.add('hidden');
    }
  }

  return {
    renderReports,
    updateBadgesAndAlerts,
  };
})();
