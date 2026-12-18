import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


class MigrationStorageTests(unittest.TestCase):
    def sample_payload(self):
        return {
            "schemaVersion": 4,
            "revision": 27,
            "stationId": "station-test",
            "generationId": "generation-test",
            "users": [{
                "name": "Operador Teste",
                "role": "Almoxarife",
                "active": True,
                "hasPin": True,
                "pinHash": "synthetic-hash",
                "pinSalt": "synthetic-salt",
                "pinIter": 100000
            }],
            "activeOperator": "Operador Teste",
            "withdrawals": [{"id": "wd-1", "protocol": "RET-01", "items": [{"product": "Gaze", "quantity": 2}]}],
            "loansOut": [],
            "loansIn": [],
            "stockItems": [{"id": "st-1", "product": "Gaze", "extraFieldToPreserve": {"batch": "L-1"}}],
            "stockMovements": [],
            "shiftHandovers": [],
            "auditLog": [{"id": "au-1", "action": "Teste"}],
            "deletedRecords": [],
            "dismissedBatches": [],
            "customFutureField": {"keep": True}
        }

    def test_validation_keeps_extra_fields(self):
        payload = self.sample_payload()
        report = server.inspect_payload(payload)
        self.assertEqual(report["counts"]["withdrawals"], 1)
        self.assertEqual(payload["customFutureField"], {"keep": True})
        self.assertEqual(payload["stockItems"][0]["extraFieldToPreserve"]["batch"], "L-1")

    def test_sqlite_round_trip_preserves_document(self):
        with tempfile.TemporaryDirectory() as folder:
            db_path = Path(folder) / "test.sqlite3"
            server.init_database(db_path)
            payload = self.sample_payload()
            saved = server.save_state(payload, None, "Teste inicial", db_path)
            restored = server.get_state(db_path)
            self.assertEqual(saved["version"], 1)
            self.assertEqual(restored["data"], payload)
            self.assertEqual(restored["data"]["customFutureField"], {"keep": True})

    def test_stale_write_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            db_path = Path(folder) / "test.sqlite3"
            server.init_database(db_path)
            payload = self.sample_payload()
            server.save_state(payload, None, "Teste inicial", db_path)
            with self.assertRaises(RuntimeError):
                server.save_state(payload, 0, "Escrita obsoleta", db_path)

    def test_checksum_verification(self):
        payload = self.sample_payload()
        payload["_backupMeta"] = {"checksumSha256": server.checksum_for_payload(payload)}
        report = server.inspect_payload(payload, verify_checksum=True)
        self.assertEqual(report["checksum_status"], "verified")
        payload["revision"] = 28
        with self.assertRaises(ValueError):
            server.inspect_payload(payload, verify_checksum=True)


if __name__ == "__main__":
    unittest.main()
