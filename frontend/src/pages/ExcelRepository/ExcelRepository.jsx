import React, { useState, useEffect } from "react";
import { UploadCloud, CheckCircle, Play, FileText, Settings, X, Database, PlayCircle, Loader2 } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useData } from "../../contexts/DataContext";
import { useNavigate } from "react-router-dom";
import { api } from "../../utils/api";

export default function ExcelRepository() {
  const { activeProject } = useData();
  const navigate = useNavigate();

  const [file, setFile] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [repository, setRepository] = useState(null);
  const [testCases, setTestCases] = useState([]);
  const [selectedCases, setSelectedCases] = useState([]);
  const [targetUrl, setTargetUrl] = useState("https://www.saucedemo.com/");
  const [executionMode, setExecutionMode] = useState("sequential");
  const [parallelWorkers, setParallelWorkers] = useState(4);
  const [isExecuting, setIsExecuting] = useState(false);

  // If a repository is already loaded, we can fetch it. For simplicity in this flow,
  // we'll just handle the single upload session state here.

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  };

  const handleUpload = async () => {
    if (!file) return alert("Please select a file first");
    if (!activeProject) return alert("Please select an active project from the Projects Space first.");
    setIsUploading(true);

    const formData = new FormData();
    formData.append("file", file);
    formData.append("projectId", activeProject.id);

    try {
      const data = await api.request("/api/v1/excel/upload", {
        method: "POST",
        body: formData
      });
      
      if (data.repositoryId) {
        // Fetch the loaded repository
        fetchRepository(data.repositoryId);
      } else {
        alert("Upload failed");
      }
    } catch (err) {
      alert("Failed to upload: " + err.message);
    } finally {
      setIsUploading(false);
    }
  };

  const fetchRepository = async (repoId) => {
    try {
      const data = await api.request(`/api/v1/excel/repository/${repoId}`);
      setRepository(data);
      setTestCases(data.testCases || []);
    } catch (err) {
      console.error(err);
    }
  };

  const toggleCase = (id) => {
    setSelectedCases(prev => 
      prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]
    );
  };

  const toggleAll = () => {
    if (selectedCases.length === testCases.length) {
      setSelectedCases([]);
    } else {
      setSelectedCases(testCases.map(tc => tc.id));
    }
  };

  const handleExecute = async () => {
    if (selectedCases.length === 0) return alert("Select at least one test case to run.");
    setIsExecuting(true);

    try {
      const data = await api.request("/api/v1/excel/execute-batch", {
        method: "POST",
        body: JSON.stringify({
          repositoryId: repository.id,
          testCaseIds: selectedCases,
          targetUrl,
          browser: "chromium",
          executionMode,
          parallelWorkers: executionMode === "parallel" ? parallelWorkers : 1
        })
      });

      if (data.executions) {
        alert(`Successfully queued ${selectedCases.length} tests. Moving to Execution Dashboard.`);
        navigate("/execution", { state: { usr: { autonomous: true, executionIds: data.executions } } });
      } else {
        alert("Execution failed");
      }
    } catch (err) {
      alert("Execution error: " + err.message);
    } finally {
      setIsExecuting(false);
    }
  };

  return (
    <div className="flex-1 p-8 pb-32 h-screen overflow-y-auto w-full">
      <div className="max-w-6xl mx-auto space-y-6">
        
        <header className="mb-8">
          <h1 className="text-3xl font-extrabold text-white tracking-tight flex items-center gap-3">
            <Database className="w-8 h-8 text-emerald-400" />
            Enterprise Excel Test Repository
          </h1>
          <p className="text-slate-400 mt-2 text-sm max-w-2xl">
            Upload your existing QA Test Cases in `.xlsx` format. NovaTest AI will automatically map the columns, normalize the test logic, and bind your test data for autonomous Playwright execution.
          </p>
        </header>

        {!repository ? (
          <div className="glass-panel p-8 rounded-2xl border border-white/10 flex flex-col items-center justify-center min-h-[400px]">
            <div className="w-20 h-20 bg-emerald-500/10 rounded-full flex items-center justify-center mb-6">
              <UploadCloud className="w-10 h-10 text-emerald-400" />
            </div>
            <h2 className="text-xl font-bold text-white mb-2">Upload Test Repository</h2>
            <p className="text-sm text-slate-400 mb-8 text-center max-w-md">
              Select an `.xlsx` file containing your manual test cases. We support standard columns like Test Case ID, Use Case, Scenario, Steps, and Test Data.
            </p>
            
            <input 
              type="file" 
              accept=".xlsx, .xls"
              onChange={handleFileChange}
              className="hidden" 
              id="excel-upload" 
            />
            <div className="flex gap-4 items-center">
              <label 
                htmlFor="excel-upload"
                className="px-6 py-3 bg-slate-800 hover:bg-slate-700 text-white font-medium rounded-xl border border-white/10 cursor-pointer transition-colors"
              >
                {file ? file.name : "Select Excel File"}
              </label>
              
              {file && (
                <button 
                  onClick={handleUpload}
                  disabled={isUploading}
                  className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl shadow-lg shadow-emerald-500/20 flex items-center gap-2 transition-all disabled:opacity-50"
                >
                  {isUploading ? <Loader2 className="w-5 h-5 animate-spin" /> : <UploadCloud className="w-5 h-5" />}
                  {isUploading ? "Uploading & Parsing..." : "Import Test Cases"}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="glass-panel p-6 rounded-2xl border border-white/10 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <FileText className="w-5 h-5 text-indigo-400" />
                  {repository.filename}
                </h2>
                <div className="flex gap-4 mt-2 text-sm">
                  <span className="text-slate-400">Total Cases: <span className="text-white font-bold">{testCases.length}</span></span>
                  <span className="text-slate-400">Selected: <span className="text-emerald-400 font-bold">{selectedCases.length}</span></span>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 bg-slate-900/50 px-3 py-1.5 rounded-lg border border-white/5">
                  <span className="text-xs text-slate-400">Target URL</span>
                  <input 
                    type="text" 
                    value={targetUrl}
                    onChange={(e) => setTargetUrl(e.target.value)}
                    className="bg-transparent border-none text-white text-sm focus:outline-none w-48"
                  />
                </div>

                <div className="flex items-center gap-2 bg-slate-900/50 px-3 py-1.5 rounded-lg border border-white/5">
                  <span className="text-xs text-slate-400">Mode:</span>
                  <select 
                    value={executionMode} 
                    onChange={(e) => setExecutionMode(e.target.value)}
                    className="bg-transparent border-none text-white text-sm focus:outline-none"
                  >
                    <option value="sequential">Sequential</option>
                    <option value="parallel">Parallel</option>
                  </select>
                </div>
                
                {executionMode === "parallel" && (
                  <div className="flex items-center gap-2 bg-slate-900/50 px-3 py-1.5 rounded-lg border border-white/5">
                    <span className="text-xs text-slate-400">Workers:</span>
                    <input 
                      type="number" 
                      min="1"
                      max="10"
                      value={parallelWorkers}
                      onChange={(e) => setParallelWorkers(Number(e.target.value))}
                      className="bg-transparent border-none text-white text-sm focus:outline-none w-12"
                    />
                  </div>
                )}

                <button
                  onClick={handleExecute}
                  disabled={isExecuting || selectedCases.length === 0}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl shadow-lg shadow-indigo-500/20 flex items-center gap-2 transition-all disabled:opacity-50"
                >
                  {isExecuting ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlayCircle className="w-4 h-4" />}
                  Run Selected ({selectedCases.length})
                </button>
              </div>
            </div>

            <div className="glass-panel rounded-2xl border border-white/10 overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/5 bg-slate-900/50">
                    <th className="p-4 w-12">
                      <input 
                        type="checkbox" 
                        checked={selectedCases.length === testCases.length && testCases.length > 0}
                        onChange={toggleAll}
                        className="rounded bg-slate-800 border-white/20 text-indigo-500 focus:ring-indigo-500"
                      />
                    </th>
                    <th className="p-4 text-xs font-bold text-slate-400 uppercase">TC ID</th>
                    <th className="p-4 text-xs font-bold text-slate-400 uppercase">Use Case</th>
                    <th className="p-4 text-xs font-bold text-slate-400 uppercase">Scenario</th>
                    <th className="p-4 text-xs font-bold text-slate-400 uppercase">Test Data</th>
                    <th className="p-4 text-xs font-bold text-slate-400 uppercase">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {testCases.map((tc, idx) => (
                    <tr key={tc.id} className={`border-b border-white/5 hover:bg-white/[0.02] transition-colors ${selectedCases.includes(tc.id) ? 'bg-indigo-500/5' : ''}`}>
                      <td className="p-4">
                        <input 
                          type="checkbox" 
                          checked={selectedCases.includes(tc.id)}
                          onChange={() => toggleCase(tc.id)}
                          className="rounded bg-slate-800 border-white/20 text-indigo-500 focus:ring-indigo-500"
                        />
                      </td>
                      <td className="p-4 text-sm font-medium text-slate-300">{tc.originalId || `Row ${tc.sourceRow || idx+2}`}</td>
                      <td className="p-4 text-sm text-slate-400">{tc.useCase || '-'}</td>
                      <td className="p-4 text-sm text-white font-medium">{tc.scenario}</td>
                      <td className="p-4 text-xs text-slate-500 max-w-[200px] truncate">
                        {tc.testData ? tc.testData : '-'}
                      </td>
                      <td className="p-4">
                        <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-800 text-slate-300 border border-white/5">
                          {tc.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {testCases.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-500">No test cases found in this repository.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
