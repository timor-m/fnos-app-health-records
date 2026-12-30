import unittest
from pathlib import Path

from packaging.requirements import Requirement


class RuntimeRequirementsTests(unittest.TestCase):
    def test_linux_x86_numpy_baseline_for_all_ocr_backends(self):
        root = Path(__file__).parent
        for name in ("requirements.txt", "requirements-table.txt"):
            self.assertIn("-r requirements-common.txt", (root / name).read_text().splitlines())
        setup = (root / "setup-runtime.sh").read_text()
        onnx = setup.split("install_onnxruntime_backend() {", 1)[1].split("\n}", 1)[0]
        self.assertIn('-r "${SCRIPT_DIR}/requirements-common.txt"', onnx)

        common = (root / "requirements-common.txt").read_text().splitlines()
        numpy = Requirement(next(line for line in common if line.startswith("numpy")))
        self.assertTrue(numpy.marker.evaluate({"sys_platform": "linux", "platform_machine": "x86_64"}))
        self.assertFalse(numpy.marker.evaluate({"sys_platform": "linux", "platform_machine": "aarch64"}))
        self.assertFalse(numpy.marker.evaluate({"sys_platform": "darwin", "platform_machine": "x86_64"}))
        self.assertIn("2.3.5", numpy.specifier)
        self.assertNotIn("2.4.0", numpy.specifier)
