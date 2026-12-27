    if (!isLoggedIn() || (getCurrentUser()?.role !== 'admin' && getCurrentUser()?.role !== 'root')) {
      window.location.href = '/index.html';
    }

    const problemPicker = window.MojContestProblems.mount(document.getElementById('contestProblemsPicker'), {
      problems: [],
      allowEvalType: true
    });

    document.getElementById('newContestForm').addEventListener('submit', async (e) => {
      e.preventDefault();

      const name = document.getElementById('contestName').value.trim();
      const startTime = document.getElementById('startTime').value;
      const duration = parseInt(document.getElementById('duration').value, 10);
      const participantsInput = document.getElementById('participants').value.trim();
      const isPublic = document.getElementById('isPublic').checked;

      if (!name || !startTime || !duration) {
        document.getElementById('message').textContent = 'Please fill in all required fields.';
        return;
      }

      const problems = problemPicker.getProblems().map((p) => ({
        problemId: p.problemId,
        evalType: p.evalType
      }));
      if (!problems.length) {
        document.getElementById('message').textContent = 'Please add at least one problem.';
        document.getElementById('message').style.color = 'var(--danger)';
        return;
      }

      const participants = participantsInput.split(',').map(u => u.trim()).filter(u => u);

      const body = {
        name,
        startTime: new Date(startTime).toISOString(),
        duration,
        problems,
        participants,
        public: isPublic,
        special: document.getElementById('isSpecial').checked,
        noFeedback: document.getElementById('isNoFeedback').checked
      };

      try {
        const result = await apiCall('/api/contests?action=adminCreate', 'POST', body);
        if (result.success) {
          document.getElementById('message').style.color = '#2e7d32';
          document.getElementById('message').textContent = `Contest created with ID: ${result.id}. Redirecting...`;
          setTimeout(() => { window.location.href = '/admin/contest'; }, 1500);
        } else {
          document.getElementById('message').style.color = 'var(--danger)';
          document.getElementById('message').textContent = result.message || 'Error';
        }
      } catch (err) {
        document.getElementById('message').style.color = 'var(--danger)';
        document.getElementById('message').textContent = 'Network error';
      }
    });
